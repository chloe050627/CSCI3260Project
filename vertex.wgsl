// Vertex stage. This file is loaded first and joined with fragment.wgsl into
// a single shader module, so the structs and bindings below are shared.

struct Frame {
  viewProj : mat4x4f,
  eye      : vec4f,
  lightDir : vec4f,
};

struct Object {
  model : mat4x4f,
  tint  : vec4f,   // rgb = tint color, a = opacity
  mixes : vec4f,   // x = tint amount, y = glow amount
};

@group(0) @binding(0) var<uniform> frame : Frame;
@group(1) @binding(0) var<uniform> obj : Object;

struct VSOut {
  @builtin(position) clip : vec4f,
  @location(0) world  : vec3f,
  @location(1) normal : vec3f,
  @location(2) color  : vec3f,
};

@vertex
fn vs(@location(0) position : vec3f,
      @location(1) normal : vec3f,
      @location(2) color : vec3f) -> VSOut {
  var out : VSOut;
  let world = obj.model * vec4f(position, 1.0);
  out.clip = frame.viewProj * world;
  out.world = world.xyz;
  // Model matrices are rigid (rotation + translation), so no inverse-transpose.
  out.normal = (obj.model * vec4f(normal, 0.0)).xyz;
  out.color = mix(color, obj.tint.rgb, obj.mixes.x);
  return out;
}
