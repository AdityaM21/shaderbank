// Resolves a DialKit config into the plain values it starts with, so a shader
// can be rendered (for example as a card preview) without mounting a panel.
export function defaultsFromConfig(config) {
  const out = {};
  for (const [key, def] of Object.entries(config)) {
    if (key.startsWith("_")) continue;
    if (Array.isArray(def)) {
      out[key] = def[0];
    } else if (def && typeof def === "object") {
      if (def.type === "action") continue;
      if (def.type === "select") {
        const first = def.options[0];
        out[key] = def.default ?? (typeof first === "string" ? first : first.value);
      } else if (typeof def.type === "string") {
        out[key] = def.default ?? "";
      } else {
        out[key] = defaultsFromConfig(def);
      }
    } else {
      out[key] = def;
    }
  }
  return out;
}
