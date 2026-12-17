const { PhonicClient, PhonicError } = require(process.argv[2] + "/phonic-node/dist/cjs/index.js");
const c = new PhonicClient({ apiKey: process.env.PHONIC_QIONG_TEST_API_KEY, environment: { base: "https://api.test.phonic.ai/v1", production: "wss://api.test.phonic.ai" } });
const results = [], turns = []; let cur = [];
const ok = (n, cond, d = "") => { results.push(!!cond); console.log((cond ? "PASS " : "FAIL ") + n, d); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function err(n, p, code) { try { const r = await p; ok(n, false, "got 200 " + JSON.stringify(r)); } catch (e) { ok(n, e instanceof PhonicError && e.statusCode === code, `${e.name} ${e.statusCode} ${JSON.stringify(e.body)}`); } }
async function waitTurn(n, t = 25000) { const t0 = Date.now(); while (turns.length < n && Date.now() - t0 < t) await sleep(100); return turns[n - 1]; }
(async () => {
  ok("regression agents.list", await c.agents.list());
  const sock = await c.conversations.connect(); await sock.waitForOpen();
  let conv;
  sock.on("message", (m) => {
    if (m.type === "conversation_created") conv = m.conversation_id;
    else if (m.type === "audio_chunk" && m.text) cur.push(m.text);
    else if (m.type === "assistant_finished_speaking") { turns.push(cur.join("")); cur = []; }
    else if (m.type === "error" || m.type === "warning") console.log("  socket", JSON.stringify(m));
  });
  sock.sendConfig({ type: "config", system_prompt: "You are a test agent. Reply in one short sentence.", welcome_message: "", input_format: "pcm_44100", output_format: "pcm_44100" });
  const silence = Buffer.alloc(1764).toString("base64");
  const pump = setInterval(() => sock.sendAudioChunk({ type: "audio_chunk", audio: silence }), 20);
  const t0 = Date.now(); while (!conv && Date.now() - t0 < 15000) await sleep(100);
  ok("conversation_created", conv, conv);
  let r = await c.conversations.control(conv, { type: "say", text: "Pineapple seventeen." });
  ok("say -> 200 success", r.success === true); let tx = await waitTurn(1); ok("say spoken verbatim", tx && /pineapple/i.test(tx), JSON.stringify(tx));
  r = await c.conversations.control(conv, { type: "add_system_message", system_message: "The secret word is banana." }); ok("add_system_message -> 200", r.success);
  const raw = await c.conversations.control(conv, { type: "generate_reply", user_message: "What is the secret word? Answer with just the word." }).withRawResponse();
  ok("generate_reply -> 200 (withRawResponse)", raw.data.success && raw.rawResponse.status === 200);
  tx = await waitTurn(2); ok("reply used system message", tx && /banana/i.test(tx), JSON.stringify(tx));
  r = await c.conversations.control(conv, { type: "update_tools_subset", tools: ["natural_conversation_ending", { type: "built_in", name: "keypad_input", tool_config: { speech_before_tool_call: "optional" } }] });
  ok("update_tools_subset (name + built_in object) -> 200", r.success);
  await err("update_tools_subset unknown tool -> 409", c.conversations.control(conv, { type: "update_tools_subset", tools: ["no_such_tool_xyz"] }), 409);
  r = await c.conversations.control(conv, { type: "update_system_prompt", system_prompt: "You are a pirate. Reply in one short sentence." }); ok("update_system_prompt -> 200", r.success);
  await err("second update_system_prompt -> 409", c.conversations.control(conv, { type: "update_system_prompt", system_prompt: "x" }), 409);
  await err("invalid say (empty text) -> 400", c.conversations.control(conv, { type: "say", text: "" }), 400);
  await err("unknown conversation -> 404", c.conversations.control("conv_does_not_exist", { type: "generate_reply" }), 404);
  ok("regression conversations.get", await c.conversations.get(conv));
  clearInterval(pump); sock.close(); await sleep(3000);
  await err("control after conversation ended -> 409", c.conversations.control(conv, { type: "generate_reply" }), 409);
  const n = 48000, b = Buffer.alloc(44 + n * 2); b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(24000, 24); b.writeUInt32LE(48000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(8000 * Math.sin(2 * Math.PI * 440 * i / 24000)), 44 + i * 2);
  try { const w = await c.watermark.detect(b); ok("watermark.detect -> 200", w.watermark_detected === false, JSON.stringify(w)); } catch (e) { ok("watermark.detect", false, `${e.statusCode} ${JSON.stringify(e.body)}`); }
  console.log("conv", conv, "turns", JSON.stringify(turns)); console.log(`${results.filter(Boolean).length}/${results.length} passed`); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
