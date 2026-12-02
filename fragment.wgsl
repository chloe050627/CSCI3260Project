// Fragment stage. Uses Frame, Object, VSOut, `frame` and `obj` from vertex.wgsl.

// Per-pixel Blinn-Phong lighting (ambient + diffuse + specular).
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
