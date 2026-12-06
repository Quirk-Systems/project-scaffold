import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FIXTURE } from "../../public/halo/receipt.mjs";

class FakeElement {
  constructor(dataset = {}) {
    this.dataset = dataset;
    this.attributes = {};
    this.listeners = new Map();
    this.hidden = false;
    this.disabled = false;
    this.value = "";
    this.textContent = "";
    this.focused = false;
  }
  addEventListener(name, listener) {
    this.listeners.set(name, listener);
  }
  setAttribute(name, value) {
    this.attributes[name] = value;
  }
  getAttribute(name) {
    return this.attributes[name];
  }
  click() {
    return this.listeners.get("click")?.({ preventDefault() {} });
  }
  input() {
    return this.listeners.get("input")?.();
  }
  focus() {
    this.focused = true;
  }
  scrollIntoView(options) {
    this.scrolled = true;
    this.scrollOptions = options;
  }
}

const HTML = readFileSync(
  new URL("../../public/halo/index.html", import.meta.url),
  "utf8",
);

function installDom() {
  const choices = ["A", "B", "OTHER"].map(
    (choice) => new FakeElement({ choice }),
  );
  const takes = ["more_bite", "keep_rhythm", "surprise_me", "no_tag"].map(
    (take) => new FakeElement({ take }),
  );
  const takeLabels = Object.keys(FIXTURE.humanTakes).map(
    (takeLabel) => new FakeElement({ takeLabel }),
  );
  const elements = Object.fromEntries(
    [
      "selection-status",
      "approve",
      "reset",
      "feedback",
      "result",
      "receipt",
      "digest",
      "verified",
      "copy-status",
      "copy",
      "prompt-text",
      "original-text",
      "text-a",
      "text-b",
    ].map((id) => [id, new FakeElement()]),
  );
  elements.result.hidden = true;
  globalThis.document = {
    querySelectorAll(selector) {
      return selector === "[data-choice]"
        ? choices
        : selector === "[data-take]"
          ? takes
          : selector === "[data-take-label]"
            ? takeLabels
          : [];
    },
    querySelector(selector) {
      return elements[selector.slice(1)];
    },
    getElementById(id) {
      return elements[id];
    },
  };
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      clipboard: {
        async writeText(s) {
          globalThis.clipboardText = s;
        },
      },
    },
  });
  return { choices, takes, takeLabels, elements };
}

test("L2-01: HTML contains usable native controls, exact asset imports, no external telemetry", () => {
  assert.match(HTML, /<html lang="en">/);
  assert.match(HTML, /<meta name="viewport"/);
  assert.match(HTML, /<script type="module" src="\.\/halo\.mjs"><\/script>/);
  assert.match(HTML, /aria-live="polite"/);
  assert.match(HTML, /prefers-reduced-motion/);
  assert.match(HTML, /@media\(max-width: 680px\)/);
  assert.doesNotMatch(HTML, /<script[^>]+https?:\/\//);
  assert.doesNotMatch(HTML, /<iframe/);
  for (const option of ["A", "B", "OTHER"])
    assert.match(HTML, new RegExp(`data-choice="${option}"`));
  assert.match(
    HTML,
    /<div class="compare" role="group" aria-label="Choose one creative direction or neither">[\s\S]*data-choice="OTHER"/,
  );
  assert.match(HTML, /id="approve" disabled/);
});

test("L2-02: complete client interaction generates verified A, B, and OTHER receipts", async () => {
  const { choices, takes, takeLabels, elements } = installDom();
  // Import once after injecting a deterministic in-memory DOM.
  await import("../../public/halo/halo.mjs");
  assert.equal(elements.approve.disabled, true);
  assert.match(elements["prompt-text"].textContent, /personal/);
  assert.deepEqual(
    takeLabels.map((element) => element.textContent),
    Object.values(FIXTURE.humanTakes),
  );
  choices[0].click();
  takes[0].click();
  elements.feedback.value = "Keep the tension.";
  elements.feedback.input();
  assert.equal(elements.approve.disabled, false);
  await elements.approve.click();
  assert.equal(elements.result.hidden, false);
  const a = JSON.parse(elements.receipt.textContent);
  assert.equal(a.choice, "A");
  assert.equal(a.take, "more_bite");
  assert.equal(a.feedback, "Keep the tension.");
  assert.equal(a.applied, false);
  assert.match(elements.verified.textContent, /VERIFIED/);
  assert.equal(elements.result.scrollOptions.behavior, "auto");
  assert.match(elements["selection-status"].textContent, /recorded, verified/);
  await elements.copy.click();
  assert.equal(JSON.parse(globalThis.clipboardText).digest, a.digest);
  choices[2].click();
  assert.equal(elements.result.hidden, true);
  await elements.approve.click();
  assert.equal(JSON.parse(elements.receipt.textContent).choice, "OTHER");
  assert.equal(JSON.parse(elements.receipt.textContent).chosen_sha256, null);
  elements.reset.click();
  assert.equal(elements.approve.disabled, true);
  assert.equal(elements.result.hidden, true);
  assert.equal(choices[0].focused, true);
  choices[1].click();
  await elements.approve.click();
  assert.equal(JSON.parse(elements.receipt.textContent).choice, "B");
  assert.equal(JSON.parse(elements.receipt.textContent).take, "no_tag");
});

test("L2-03: feedback edited during hashing requires a fresh approval", async (t) => {
  const { choices, elements } = installDom();
  await import("../../public/halo/halo.mjs?feedback-race");
  const realDigest = globalThis.crypto.subtle.digest.bind(
    globalThis.crypto.subtle,
  );
  let release;
  const barrier = new Promise((resolve) => {
    release = resolve;
  });
  let first = true;
  t.mock.method(globalThis.crypto.subtle, "digest", async (...args) => {
    if (first) {
      first = false;
      await barrier;
    }
    return realDigest(...args);
  });
  choices[0].click();
  elements.feedback.value = "Approved words";
  const pending = elements.approve.click();
  assert.equal(elements.feedback.disabled, true);
  // A queued/programmatic input must also invalidate the pending approval.
  elements.feedback.value = "Changed after approval";
  elements.feedback.input();
  release();
  await pending;
  assert.equal(
    elements.result.hidden,
    true,
    "stale approval must not reappear",
  );
  assert.equal(elements.receipt.textContent, "");
  assert.equal(elements.approve.disabled, false);
  assert.equal(elements.feedback.disabled, false);
  await elements.approve.click();
  assert.equal(
    JSON.parse(elements.receipt.textContent).feedback,
    "Changed after approval",
  );
});

test("L2-04: unavailable hashing clears old proof, fails closed, and permits retry", async (t) => {
  const { choices, elements } = installDom();
  await import("../../public/halo/halo.mjs?hash-failure");
  choices[1].click();
  await elements.approve.click();
  const digestMock = t.mock.method(
    globalThis.crypto.subtle,
    "digest",
    async () => {
      throw new Error("Crypto unavailable");
    },
  );
  const clipboard = t.mock.method(
    navigator.clipboard,
    "writeText",
    async () => {},
  );
  await elements.approve.click();
  assert.equal(elements.receipt.textContent, "");
  assert.equal(elements.digest.textContent, "");
  assert.match(elements.verified.textContent, /REJECTED/);
  assert.match(
    elements["selection-status"].textContent,
    /No approved proof was created/,
  );
  assert.equal(elements.approve.disabled, false);
  assert.equal(elements.feedback.disabled, false);
  await elements.copy.click();
  assert.equal(clipboard.mock.callCount(), 0);
  digestMock.mock.restore();
  await elements.approve.click();
  assert.equal(JSON.parse(elements.receipt.textContent).choice, "B");
  assert.match(elements["copy-status"].textContent, /Local, in-memory receipt/);
});

test("missing secure-context hashing explains how to approve", async () => {
  const { choices, elements } = installDom();
  await import("../../public/halo/halo.mjs?missing-crypto");
  choices[0].click();
  const cryptoDescriptor = Object.getOwnPropertyDescriptor(
    globalThis,
    "crypto",
  );
  Object.defineProperty(globalThis, "crypto", {
    configurable: true,
    value: {},
  });
  try {
    await elements.approve.click();
    assert.match(elements.verified.textContent, /HTTPS or localhost/);
    assert.match(
      elements["selection-status"].textContent,
      /HTTPS or localhost/,
    );
    assert.equal(elements.receipt.textContent, "");
  } finally {
    if (cryptoDescriptor) {
      Object.defineProperty(globalThis, "crypto", cryptoDescriptor);
    } else {
      delete globalThis.crypto;
    }
  }
});

test("L2-05: clipboard denial retains the verified receipt and offers manual copy", async (t) => {
  const { choices, elements } = installDom();
  await import("../../public/halo/halo.mjs?clipboard-denied");
  choices[2].click();
  await elements.approve.click();
  const receipt = elements.receipt.textContent;
  t.mock.method(navigator.clipboard, "writeText", async () => {
    throw new Error("Denied");
  });
  await elements.copy.click();
  assert.equal(elements.receipt.textContent, receipt);
  assert.match(elements["copy-status"].textContent, /Select the receipt text/);
  assert.equal(JSON.parse(receipt).authority, "none");
});

test("normalization expansion gives a correction message and allows retry", async () => {
  const { choices, elements } = installDom();
  await import("../../public/halo/halo.mjs?normalized-feedback");
  choices[0].click();
  elements.feedback.value = "\u0958".repeat(81);
  await elements.approve.click();
  assert.match(elements.verified.textContent, /at most 160 Unicode code points/);
  assert.equal(elements.receipt.textContent, "");
  elements.feedback.value = "\u0958".repeat(80);
  elements.feedback.input();
  await elements.approve.click();
  assert.equal([...JSON.parse(elements.receipt.textContent).feedback].length, 160);
  assert.match(elements.verified.textContent, /VERIFIED/);
});

test("stale clipboard successes and failures do not update a changed or replaced receipt", async () => {
  const { choices, elements } = installDom();
  await import("../../public/halo/halo.mjs?clipboard-race");
  choices[0].click();
  await elements.approve.click();
  for (const failure of [false, true]) {
    let settle;
    navigator.clipboard.writeText = () => new Promise((resolve, reject) => {
      settle = failure ? () => reject(new Error("Denied")) : resolve;
    });
    const pending = elements.copy.click();
    choices[1].click();
    await elements.approve.click();
    const currentStatus = elements["copy-status"].textContent;
    settle();
    await pending;
    assert.equal(elements["copy-status"].textContent, currentStatus);
    assert.equal(JSON.parse(elements.receipt.textContent).choice, "B");
  }
  let settle;
  navigator.clipboard.writeText = () => new Promise((resolve) => { settle = resolve; });
  const pending = elements.copy.click();
  await elements.approve.click();
  const currentStatus = elements["copy-status"].textContent;
  settle();
  await pending;
  assert.equal(elements["copy-status"].textContent, currentStatus);
});
