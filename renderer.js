// Raw WebGPU: device setup, pipelines, buffers and the render pass.

import { FLOATS_PER_VERTEX } from "./geometry.js";
import { identity } from "./gimbal.js";

const SAMPLES = 4;            // 4x multisample anti-aliasing
const OBJECT_STRIDE = 256;    // dynamic uniform offsets must be 256-aligned
const MAX_OBJECTS = 64;
const OBJECT_BYTES = 96;      // mat4x4f + 2 * vec4f

// Fetch a text file and fail with a readable message if it is missing.
async function loadText(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load ${url} (${response.status}).`);
  return response.text();
}

export class Renderer {
  // Asynchronous factory. Throws a readable Error if WebGPU is unavailable.
  static async create(canvas, onLost) {
    if (!navigator.gpu) {
      throw new Error("WebGPU is not available. Please use a recent Google Chrome.");
    }
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) {
      throw new Error("No GPU adapter found. Check chrome://gpu and enable " +
                      "hardware acceleration.");
    }
    const device = await adapter.requestDevice();
    device.lost.then((info) => onLost(`GPU device lost: ${info.message}. Reload the page.`));
    device.addEventListener("uncapturederror", (e) => console.error(e.error.message));

    // The two shader files share structs and bindings, so they become one module.
    const [vertexCode, fragmentCode] = await Promise.all([
      loadText("vertex.wgsl"),
      loadText("fragment.wgsl"),
    ]);
    return new Renderer(canvas, device, vertexCode + "\n" + fragmentCode);
  }

  constructor(canvas, device, shaderCode) {
    this.canvas = canvas;
    this.device = device;
    this.context = canvas.getContext("webgpu");
    this.format = navigator.gpu.getPreferredCanvasFormat();
    this.context.configure({ device, format: this.format, alphaMode: "opaque" });
    this.targets = null;       // MSAA color + depth, recreated on resize
    this.createPipelines(shaderCode);
    this.createUniforms();
  }

  createPipelines(shaderCode) {
    const device = this.device;
    const module = device.createShaderModule({ code: shaderCode });

    const uniformLayout = (dynamic) => device.createBindGroupLayout({
      entries: [{
        binding: 0,
        visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
        buffer: { type: "uniform", hasDynamicOffset: dynamic },
      }],
    });
    this.frameLayout = uniformLayout(false);
    this.objectLayout = uniformLayout(true);
    const layout = device.createPipelineLayout({
      bindGroupLayouts: [this.frameLayout, this.objectLayout],
    });

    // position, normal and color: three float32x3 attributes per vertex
    const vertexBuffers = [{
      arrayStride: FLOATS_PER_VERTEX * 4,
      attributes: [0, 1, 2].map((i) =>
        ({ shaderLocation: i, offset: i * 12, format: "float32x3" })),
    }];

    const alphaBlend = {
      color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha" },
      alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha" },
    };

    const makePipeline = (entryPoint, topology, transparent) => device.createRenderPipeline({
      layout,
      vertex: { module, entryPoint: "vs", buffers: vertexBuffers },
      fragment: {
        module,
        entryPoint,
        targets: [{ format: this.format, blend: transparent ? alphaBlend : undefined }],
      },
      primitive: { topology, cullMode: "none" },
      // Transparent objects test depth but do not write it.
      depthStencil: {
        format: "depth24plus",
        depthWriteEnabled: !transparent,
        depthCompare: "less",
      },
      multisample: { count: SAMPLES },
    });

    this.pipelines = {
      solid: makePipeline("fsLit", "triangle-list", false),
      lines: makePipeline("fsFlat", "line-list", false),
      ghost: makePipeline("fsLit", "triangle-list", true),
    };
  }

  createUniforms() {
    const device = this.device;
    const usage = GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST;

    this.frameData = new Float32Array(24);           // mat4 + 2 * vec4
    this.frameBuffer = device.createBuffer({ size: this.frameData.byteLength, usage });

    this.objectData = new Float32Array(OBJECT_STRIDE * MAX_OBJECTS / 4);
    this.objectBuffer = device.createBuffer({ size: this.objectData.byteLength, usage });

    this.frameGroup = device.createBindGroup({
      layout: this.frameLayout,
      entries: [{ binding: 0, resource: { buffer: this.frameBuffer } }],
    });
    this.objectGroup = device.createBindGroup({
      layout: this.objectLayout,
      entries: [{ binding: 0, resource: { buffer: this.objectBuffer, size: OBJECT_BYTES } }],
    });
  }

  // Upload a static mesh, or allocate a dynamic one with spare capacity.
  createMesh(data, capacityFloats = data.length) {
    const buffer = this.device.createBuffer({
      size: Math.max(4, capacityFloats) * 4,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
    const mesh = { buffer, count: 0, capacity: capacityFloats };
    this.updateMesh(mesh, data);
    return mesh;
  }

  updateMesh(mesh, data) {
    const length = Math.min(data.length, mesh.capacity);
    if (length > 0) this.device.queue.writeBuffer(mesh.buffer, 0, data, 0, length);
    mesh.count = length / FLOATS_PER_VERTEX;
  }

  // Match the drawing buffer to the on-screen size (sharp on HiDPI).
  resize() {
    const max = this.device.limits.maxTextureDimension2D;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.min(max, Math.round(this.canvas.clientWidth * dpr)));
    const height = Math.max(1, Math.min(max, Math.round(this.canvas.clientHeight * dpr)));
    if (this.targets && this.canvas.width === width && this.canvas.height === height) return;

    this.canvas.width = width;
    this.canvas.height = height;
    if (this.targets) {
      this.targets.color.destroy();
      this.targets.depth.destroy();
    }

    const makeTexture = (format) => this.device.createTexture({
      size: [width, height],
      format,
      sampleCount: SAMPLES,
      usage: GPUTextureUsage.RENDER_ATTACHMENT,
    });
    this.targets = { color: makeTexture(this.format), depth: makeTexture("depth24plus") };
  }

  // Draw one frame.
  // items: [{ mesh, pipeline, model, tint: [r, g, b], tintMix, glow, alpha }]
  // Opaque items must come before transparent ones.
  render(frame, items) {
    this.frameData.set(frame.viewProj, 0);
    this.frameData.set([...frame.eye, 1], 16);
    this.frameData.set([0.45, 0.85, 0.55, 0], 20);     // directional light
    this.device.queue.writeBuffer(this.frameBuffer, 0, this.frameData);

    // Pack all per-object data first, then upload it with a single write.
    const stride = OBJECT_STRIDE / 4;
    const count = Math.min(items.length, MAX_OBJECTS);
    for (let i = 0; i < count; i++) {
      const item = items[i];
      const at = i * stride;
      this.objectData.set(item.model || identity(), at);
      this.objectData.set([...(item.tint || [0, 0, 0]), item.alpha ?? 1], at + 16);
      this.objectData.set([item.tintMix || 0, item.glow || 0, 0, 0], at + 20);
    }
    this.device.queue.writeBuffer(this.objectBuffer, 0, this.objectData, 0, count * stride);

    const encoder = this.device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [{
        view: this.targets.color.createView(),
        resolveTarget: this.context.getCurrentTexture().createView(),
        clearValue: { r: 0.035, g: 0.052, b: 0.1, a: 1 },
        loadOp: "clear",
        storeOp: "discard",
      }],
      depthStencilAttachment: {
        view: this.targets.depth.createView(),
        depthClearValue: 1,
        depthLoadOp: "clear",
        depthStoreOp: "discard",
      },
    });

    pass.setBindGroup(0, this.frameGroup);
    for (let i = 0; i < count; i++) {
      const item = items[i];
      if (item.mesh.count === 0) continue;
      pass.setPipeline(this.pipelines[item.pipeline || "solid"]);
      pass.setBindGroup(1, this.objectGroup, [i * OBJECT_STRIDE]);
      pass.setVertexBuffer(0, item.mesh.buffer);
      pass.draw(item.mesh.count);
    }
    pass.end();
    this.device.queue.submit([encoder.finish()]);
  }
}
