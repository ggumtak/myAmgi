import { Color, DirectionalLight, HemisphereLight, MeshPhongMaterial, NeutralToneMapping,
  type Texture, type Scene, type WebGLRenderer } from 'three';

export function studio(renderer: WebGLRenderer, scene: Scene) {
  renderer.toneMapping = NeutralToneMapping;
  renderer.toneMappingExposure = 2 ** -.28;
  const fill = new HemisphereLight(0xfffbff, 0xfff9f6, Math.PI * 1.61);
  const key = new DirectionalLight(0xfff1d9, Math.PI * .33);
  key.position.set(-3.6, 5, 4.5);
  scene.add(fill, key);
  return (night: boolean) => {
    fill.color.setHex(night ? 0xe9e6ff : 0xfffbff);
    fill.intensity = Math.PI * (night ? 1.2 : 1.61);
    key.color.setHex(night ? 0xffcd8c : 0xfff1d9);
  };
}

export function finish(map: Texture) {
  const material = new MeshPhongMaterial({
    map, vertexColors: true, specular: new Color(.068, .061, .055), shininess: 30,
  });
  // Softbox reflection in view space. Only the little glass inlays are
  // pure white in the paint layer and should stay lit through a turn.
  material.onBeforeCompile = shader => {
    shader.vertexShader = 'varying float skyAccess;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      skyAccess = smoothstep(.52, 1.67, position.y);`);
    shader.fragmentShader = 'varying float skyAccess;\n' + shader.fragmentShader.replace('#include <opaque_fragment>', `
      vec3 rim = normalize(vec3(.36, .88, .30));
      float edge = pow(max(dot(normal, rim), 0.), 26.);
      float shine = pow(max(dot(normal, normalize(vec3(-.32,.45,1.))),0.), 56.);
      float gold = smoothstep(.9, .98, vColor.r) * smoothstep(.39, .44, vColor.g)
         * (1. - smoothstep(.69, .77, vColor.g))
         * max(smoothstep(.46,.49,vColor.g), 1. - smoothstep(.014,.024,vColor.b));
      float pigment = smoothstep(.28,.64,max(vColor.g,vColor.b));
      outgoingLight += vec3(1.88,1.62,1.26) * edge * (.055+.76*pigment) * skyAccess;
      outgoingLight += vec3(.037,.033,.026) * shine;
      float rose = smoothstep(.83,.96,vColor.r) * (1. - smoothstep(.33,.50,vColor.g))
        * smoothstep(.06,.15,vColor.b);
      outgoingLight += vec3(.025,.035,.058) * rose * smoothstep(.05,.65,normal.x);
      // Two tall studio reflections. Narrow highlights leave the brushed
      // gold visible in the broad faces of the crown and the bases of the horns.
      vec2 axis = normalize(normal.xz + vec2(0.,.001));
      float strip = pow(max(dot(axis, vec2(.782,.623)), 0.), 74.)
        + .42 * pow(max(dot(axis, vec2(-.564,.826)), 0.), 93.);
      outgoingLight *= 1. - .20*gold;
      outgoingLight += gold * (vec3(1.4,1.09,.75) * (edge + shine*shine)
        + vec3(.68,.44,.18)*strip);
      outgoingLight += vec3(.017, .011, .012);
      if (min(min(vColor.r,vColor.g),vColor.b) > .99) outgoingLight = vec3(3.4,3.05,3.1);
      #include <opaque_fragment>`);
  };
  return material;
}
