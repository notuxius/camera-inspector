
import assert from "node:assert/strict";
import test from "node:test";
import { readdirSync, readFileSync } from "node:fs";
import { cameraModels } from "../ui/catalog.js";
import { cameraPhotoFormat, companions, discoveredWifiAddress, hasLensShutter, lowerBound, modelSelection, parseManualCount, parseUsageDuration, rating, reportedCount, usage, validAddress } from "../ui/camera.js";

test("manual entries accept localized whole numbers up to the uint32 limit", () => {
  assert.equal(parseManualCount("৮৭০০০"), 87000);
  assert.equal(parseManualCount(" ٤٢ "), 42);
  assert.equal(parseManualCount("4294967295"), 4294967295);
  for (const bad of ["", "-1", "4,000", "1.5", "4294967296"]) assert.equal(parseManualCount(bad), null);
  const html = readFileSync(new URL("../ui/index.html", import.meta.url), "utf8");
  assert.match(html, /<input id="manual-count"[^>]+maxlength="10"/);
});

test("service durations accept total hours and localized minutes without treating blanks as zero", () => {
  assert.equal(parseUsageDuration("0:00"), 0);
  assert.equal(parseUsageDuration(" ١٢٥:٣٠ "), 7530);
  for (const bad of ["", "0", "10:60", "10:1", "-1:00", "1:02:03", "4294967296:00"]) {
    assert.equal(parseUsageDuration(bad), null);
  }
});

test("usage preserves uncertain counts and threshold crossings", () => {
  const bound = { value: 75000, isUpperBound: true, kind: "Mechanical" };
  assert.equal(lowerBound(bound), 74001);
  assert.equal(usage(bound, 150000), null);
  assert.equal(usage({ ...bound, isUpperBound: false }, 150000).zone, "Elevated");
  assert.equal(usage({ ...bound, value: 87000 }, 150000).zone, "Elevated");
  assert.equal(usage({ ...bound, kind: "Image" }, 150000), null);
  assert.equal(rating({ model: "Canon EOS 5D Mark III" })[0], 150000);
  assert.equal(rating({ model: "Nikon Z 6III" })[0], 200000);
});

test("keeps firmware-sensitive and platform-specific companion apps", () => {
  const canon = companions({ maker: "Canon", model: "Canon EOS 5D Mark III", source: "Usb" });
  assert.equal(canon.desktop.find(app => app.name === "ShutterCheck").windows, null);
  assert.ok(canon.desktop.find(app => app.name === "ShutterCheck").macOS.startsWith("https://"));
  assert.equal(companions({ maker: "Fujifilm", model: "Fujifilm X-E5" }).mobile[0].mechanical, true);
  assert.ok(companions({ maker: "Sony", model: "Sony ILCE-7M4", firmware: "4.0", source: "Arw" }).mobile[0].compatibility);
  assert.equal(companions({ maker: "Sony", model: "Sony ILCE-7M4", firmware: "Ver. 4.0", source: "Usb" }).mobile[0].name, "Creators’ App");
  const nikon = companions({ maker: "NIKON CORPORATION", model: "NIKON D750" });
  assert.deepEqual(nikon.mobile.map(app => [app.name, Boolean(app.apple), Boolean(app.google)]), [
    ["SnapBridge", false, true], ["Wireless Mobile Utility", true, false],
  ]);
  const pentax = companions({ maker: "Ricoh", model: "PENTAX K-3 Mark III Monochrome" });
  assert.match(pentax.desktop.find(app => app.name === "IMAGE Transmitter 2").macOS, /image_transmitter2_mac/);
});

test("older cameras are selectable and use model-specific ratings and companion apps", () => {
  for (const [maker, model] of [
    ["Canon", "EOS M50"], ["Nikon", "D90"], ["Fujifilm", "X100V"],
    ["Sony", "α6000"], ["Olympus", "E-M10 Mark III"], ["Panasonic", "Lumix GH5"],
  ]) assert.ok(cameraModels[maker].includes(model), model);
  assert.equal(rating({ model: "Nikon D5300" })[0], 100000);
  assert.equal(rating({ model: "Nikon D700" })[0], 150000);
  assert.equal(companions({ maker: "Canon", model: "Canon EOS Kiss M" }).mobile[0].name, "Canon Camera Connect");
  for (const [model, firmware] of [["X-T3", "5.00"], ["X-T4", "2.00"], ["X100V", "3.00"]]) {
    const reading = { maker: "Fujifilm", model };
    assert.ok(companions(reading).mobile[0].compatibility);
    assert.ok(companions({ ...reading, firmware }).mobile[0].apple);
  }
});

test("the model picker matches live, photo, and manual readings to catalog choices", () => {
  assert.deepEqual(modelSelection({ maker: "Nikon Corporation", model: "NIKON DSC D7100", source: "Usb" }),
    { maker: "Nikon", model: "D7100" });
  assert.deepEqual(modelSelection({ maker: "Canon Inc.", model: "Canon EOS Kiss M", source: "Wifi" }),
    { maker: "Canon", model: "EOS M50" });
  assert.deepEqual(modelSelection({ maker: "Sony", model: "ILCE-7M4", source: "Arw" }),
    { maker: "Sony", model: "α7 IV" });
  assert.deepEqual(modelSelection({ maker: "OM System", model: "OM System OM-3", source: "Manual" }),
    { maker: "OM System", model: "OM-3" });
  assert.deepEqual(modelSelection({ maker: "Nikon Corporation", model: "Nikon Corporation D100" }),
    { maker: "Nikon", model: "D100" });
  assert.deepEqual(modelSelection({ maker: "Example", model: "Example X1" }), { maker: "Example", model: "X1" });
  assert.equal(modelSelection({ maker: "Nikon", model: "Unknown camera" }), null);
  assert.equal(modelSelection(null), null);
});

test("manufacturer ratings and owner reports follow model aliases", () => {
  assert.equal(rating({ maker: "Panasonic", model: "DC-GH5" })[0], 200000);
  assert.equal(rating({ maker: "Ricoh", model: "PENTAX K-3 Mark III" })[0], 300000);
  assert.equal(rating({ maker: "Sony", model: "Sony α6700" })[0], 200000);
  assert.equal(reportedCount({ maker: "Canon", model: "Canon EOS Rebel SL1" })[0], 46120);
  assert.deepEqual(reportedCount({ maker: "Sony", model: "ILCE-7M4" }),
    reportedCount({ maker: "Sony", model: "α7 IV" }));
  assert.equal(reportedCount({ maker: "Sony", model: "α7 IV" })[2], 613);
  assert.equal(reportedCount({ maker: "Sony", model: "α6700" }), null);
  assert.ok(cameraModels.Leica.includes("M8"));
  assert.ok(cameraModels.Fujifilm.includes("X-H2S"));
  assert.equal(hasLensShutter({ maker: "Hasselblad", model: "907X & CFV 100C" }), true);
});

test("Dark and Slate keep their palette preference keys", () => {
  const html = readFileSync(new URL("../ui/index.html", import.meta.url), "utf8");
  assert.match(html, /value="Graphite"[^\n]*data-theme="Graphite"[^\n]*>Dark<\/span>/);
  assert.match(html, /value="Dark"[^\n]*data-theme="Dark"[^\n]*>Slate<\/span>/);
  const css = readFileSync(new URL("../ui/style.css", import.meta.url), "utf8");
  const systemDark = css.match(/\[data-theme="System"\]\) \{([^}]+)/)[1];
  const neutralDark = css.match(/\[data-theme="Graphite"\] \{([^}]+)/)[1];
  assert.equal(systemDark.replace(/\s+/g, ""), neutralDark.replace(/\s+/g, ""));
});

test("every locale provides the feedback button and form messages", () => {
  const locales = new URL("../Locales/", import.meta.url);
  const catalog = name => JSON.parse(readFileSync(new URL(name, locales), "utf8"));
  const english = catalog("en.json");
  const keys = ["SendFeedback", ...Object.keys(english).filter(key => key.startsWith("Feedback"))];
  for (const name of readdirSync(locales)) {
    if (!name.endsWith(".json") || name === "en.json") continue;
    const messages = catalog(name);
    for (const key of keys) {
      assert.ok(typeof messages[key] === "string" && messages[key].trim(), `${name}: ${key}`);
    }
    assert.notEqual(messages.SendFeedback, english.SendFeedback, name);
  }
});

test("direct Wi-Fi entry accepts IPv4 addresses without ports", () => {
  assert.ok(validAddress("192.168.1.42"));
  for (const bad of ["192.168.1.42:15740", "01.1.2.3", "239.255.255.250", "127.0.1"]) assert.equal(validAddress(bad), false);
});

test("Wi-Fi fills in a lone camera and keeps addresses the user typed or selected", () => {
  const first = { address: "192.168.50.42" };
  const second = { address: "192.168.50.43" };
  assert.equal(discoveredWifiAddress([first], "", false), first.address);
  assert.equal(discoveredWifiAddress([second], first.address, false), second.address);
  assert.equal(discoveredWifiAddress([], first.address, false), first.address);
  assert.equal(discoveredWifiAddress([first, second], first.address, false), "");
  assert.equal(discoveredWifiAddress([first, second], second.address, true), second.address);
  assert.equal(discoveredWifiAddress([first], second.address, true), second.address);
  assert.equal(discoveredWifiAddress([first], "192.168..", true), "192.168..");
});

test("photo fallback offers Fujifilm JPEG and Ricoh GR formats", () => {
  assert.equal(cameraPhotoFormat({ maker: "Fujifilm", model: "Fujifilm X-E5" }), "RAF / JPEG");
  assert.equal(cameraPhotoFormat({ maker: "Ricoh", model: "Ricoh GR IIIx" }), "DNG / JPEG");
  assert.equal(cameraPhotoFormat({ maker: "Ricoh", model: "Ricoh GR II" }), null);
});
