App.shaders =  `
struct Frame {                 
  viewProj : mat4x4f,
  eye      : vec4f,
  lightDir : vec4f,
};

struct Object {                
  model : mat4x4f,
  tint  : vec4f,               // rgb = tint color; a = opacity
  mixes : vec4f,               // x = tint amount; y = glow amount
};
@group(0) @binding(0) var<uniform> frame : Frame;
@group(1) @binding(0) var<uniform> obj : Object;

struct VSOut {
  @builtin(position) clip : vec4f,
  @location(0) world  : vec3f,
  @location(1) normal : vec3f,
  @location(2) color  : vec3f,
};

// vertex shader
@vertex
fn vs(@location(0) position : vec3f, @location(1) normal : vec3f,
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

// Fragment shader: Per-pixel Blinn-Phong lighting (ambient + diffuse + specular).
@fragment
fn fsLit(in : VSOut, @builtin(front_facing) front : bool) -> @location(0) vec4f {
  var n = normalize(in.normal);
  let v = normalize(frame.eye.xyz - in.world);
  if (dot(n, v) < 0.0) { n = -n; }          // two-sided lighting
  let l = normalize(frame.lightDir.xyz);
  let h = normalize(l + v);
  let diffuse = max(dot(n, l), 0.0);
  let fill = max(dot(n, v), 0.0);           // head light for the dark side
  let specular = pow(max(dot(n, h), 0.0), 48.0) * 0.35;
  var rgb = in.color * (0.26 + 0.58 * diffuse + 0.2 * fill) + vec3f(specular);
  rgb = mix(rgb, in.color * 1.25, obj.mixes.y);   // glow used at gimbal lock
  return vec4f(rgb, obj.tint.a);
}

// Unlit color for the floor grid lines.
@fragment
fn fsFlat(in : VSOut) -> @location(0) vec4f {
  return vec4f(in.color, obj.tint.a);
}
`;
