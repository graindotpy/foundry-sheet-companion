/** Tiny DOM helper: h("div", { class: "x", onclick }, child, "text"). Children that are null or false are skipped. */
export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for ( const [key, value] of Object.entries(attrs ?? {}) ) {
    if ( (value === null) || (value === undefined) || (value === false) ) continue;
    if ( key === "class" ) el.className = value;
    else if ( key === "dataset" ) Object.assign(el.dataset, value);
    else if ( key === "html" ) el.innerHTML = value;
    else if ( key.startsWith("on") && (typeof value === "function") ) el.addEventListener(key.slice(2), value);
    else el.setAttribute(key, value === true ? "" : String(value));
  }
  for ( const child of children.flat(Infinity) ) {
    if ( (child === null) || (child === undefined) || (child === false) ) continue;
    el.append(child.nodeType ? child : document.createTextNode(String(child)));
  }
  return el;
}

/** A button that asks the bridge for something. `fast` marks it as long-pressable (roll at once, no options). */
export function actButton(act, args, attrs, ...children) {
  return h("button", { type: "button", ...attrs, dataset: { act, args: JSON.stringify(args ?? {}), ...(attrs?.dataset ?? {}) } }, ...children);
}
