const assert = require("node:assert/strict");
const path = require("node:path");

const hookValues = [];
let hookIndex = 0;
const react = {
  useState(initial) {
    const index = hookIndex++;
    if (!(index in hookValues)) hookValues[index] = initial;
    return [hookValues[index], value => { hookValues[index] = value; }];
  },
  useRef(initial) {
    return { current: initial };
  },
};
const jsx = (type, props) => ({ type, props });
const imports = {
  react,
  "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: Symbol("Fragment") },
  three: {},
};
const component = { exports: {} };

async function loadComponent() {
  const { build } = await import("vite");
  const [bundle] = await build({
    root: path.join(__dirname, ".."),
    configFile: false,
    logLevel: "silent",
    build: {
      lib: { entry: path.join(__dirname, "../raahat_reimagined.tsx"), formats: ["cjs"], fileName: "demo" },
      write: false,
      minify: false,
      rollupOptions: { external: Object.keys(imports) },
    },
  });
  const chunk = bundle.output.find(item => item.type === "chunk");
  new Function("require", "module", "exports", chunk.code)(name => {
    assert.ok(Object.hasOwn(imports, name), `Unexpected demo dependency: ${name}`);
    return imports[name];
  }, component, component.exports);
}

function render() {
  hookIndex = 0;
  return (component.exports.default || component.exports)();
}

function descendants(node) {
  if (Array.isArray(node)) return node.flatMap(descendants);
  if (!node || typeof node !== "object") return [];
  return [node, ...descendants(node.props?.children)];
}

function text(node) {
  if (typeof node === "string") return node;
  if (Array.isArray(node)) return node.map(text).join("");
  return node?.props ? text(node.props.children) : "";
}

const button = (tree, label) => {
  const result = descendants(tree).find(node => node.type === "button" && text(node).trim() === label);
  assert.ok(result, `Missing button: ${label}`);
  return result;
};

async function run() {
  await loadComponent();
  const notice = "Demo using simulated incident data. This site does not dispatch emergency services.";
  const realFetch = global.fetch;
  global.fetch = () => { throw new Error("The SOS simulation attempted a network request"); };

  try {
    let tree = render();
    const entry = button(tree, "Try SOS demo");
    const description = descendants(tree).find(node => node.props?.id === entry.props["aria-describedby"]);
    assert.equal(text(description), notice);
    entry.props.onClick();

    tree = render();
    const form = descendants(tree).find(node => node.type === "form");
    assert.ok(form);
    assert.ok(descendants(form).some(node => node.type === "select"));
    assert.ok(descendants(form).every(node => node.type !== "input" && node.type !== "textarea"));

    let preventedSubmission = false;
    form.props.onSubmit({ preventDefault() { preventedSubmission = true; } });
    assert.equal(preventedSubmission, true);
    tree = render();
    assert.match(text(tree), /Simulation complete/);
    assert.match(text(tree), /11 minutes \(simulated\)/);

    button(tree, "Close simulation").props.onClick();
    tree = render();
    assert.doesNotMatch(text(tree), /Simulation complete/);
    button(tree, "Try SOS demo").props.onClick();
    assert.ok(button(render(), "Run SOS simulation"));
    console.log("PASS: adjacent notice, sample-only form, local simulation, no fetch, and reset on reopen.");
  } finally {
    global.fetch = realFetch;
  }
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
