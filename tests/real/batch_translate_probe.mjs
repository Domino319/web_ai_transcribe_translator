// Step 8-C の前の実測（Role 1: Researcher）: 50 発言をまとめて訳したときの、抜け・時間・トークン・費用。
// 使い方: npx tsx tests/real/batch_translate_probe.mjs <出力の JSON> [モデル…]（既定は 5 モデルを 1 回ずつ。合計 約 $0.2）
// 会議の文は合成したもの。キーは表示しない（CLAUDE.md §3-1）。
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { batchInstructions, parseRefined, refineUserText } from '../../src/translation/prompts.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const key = (n) => readFileSync(join(HERE, 'keys', n), 'utf8').trim();
const LINES = `0|So, um, before we start, can everyone see my screen? I'm sharing the, uh, rollout tracker that Priya updated last night.
1|Yeah, I can see it.
0|Okay, great. So the main thing for today is that we need to agree on who reviews the training documents, because most of the Sydney team is going to be gone from Friday.
1|Right.
0|And as you know, the first drafts are mostly done, but nobody has actually checked them against the, the new warehouse process, so...
1|Mm-hmm.
1|How many are there? Is it like twenty, or did that change after the workshop?
0|Uh, twenty-four now. We split the returns guide into two, and then there's the safety one that legal asked for.
1|Oh, wow. Okay.
1|And realistically, people are going to be working right up until the deadline just to finish the English versions, I think.
0|That's what I'm worried about. If we only get the English on the eighteenth, then translating everything by the twenty-second is, um, it's a very tough challenge.
1|Can we ask them to send us a machine translated version together with the original? Then we'd just be correcting it instead of starting from zero.
0|Yeah, that would help a lot.
0|I mean, Daniel already has a script for that, so it shouldn't be a big deal for his three documents at least.
1|Cool.
1|What about the inventory ones? Those are the really technical ones, with all the barcode settings and, and the exception codes and so on.
0|So those are Mei's. She's here until the twenty-fifth, so I'm less worried about the translation part, but she needs somebody from the platform team to confirm the codes.
1|Do we know who that would be?
0|Not yet. I asked Tomas on Monday, but he said he's completely swamped with the, uh, payment migration, so he can't commit to anything.
1|Hmm. That's not ideal.
0|No, it's not.
1|Could we get him to block out, say, one hour on the twenty-first? We collect all the questions in one document, and he goes through them in one go.
0|I like that. It's much better than, you know, drip feeding him questions every day.
1|Exactly, because then it's an unknown amount of time, and people just start ignoring the messages.
0|Okay, so let me write that down. One shared question list, and one session with Tomas on the twenty-first.
1|And the same for Priya, maybe? She wrote most of the receiving guide, and she's off from Friday.
0|She said she'd check her phone once on the twenty-second, but I don't want to ruin her holiday, so only if it's really necessary.
1|Fair enough.
0|So then, for the reviewers, I have Mei, Kenji, and myself. Is Laura available?
1|Laura's available until Wednesday, but she can only do the general ones. She doesn't know the warehouse side at all.
0|That's fine. General is fine.
1|Then I'd give her the onboarding guide, the safety one, and, uh, what was the other one...
0|The returns guide, part one?
1|Yes, that one. Part two has all the refund rules, so that should go to Kenji.
0|Okay, that makes sense. And what's the, what's the quality bar here? Are we saying final final, or just good enough to train the first group in January?
1|I think good enough. We already have a follow-up session on January fourteenth, so anything that's unclear can be fixed after that.
0|So it doesn't have to be perfect. It just has to be correct, and consistent between the documents.
1|Right, exactly. No contradictions, especially on the cut-off times.
0|Good point. The receiving guide says five thirty and the shipping guide says six o'clock, so one of them is wrong.
1|It's five thirty. They changed it in October.
0|Okay, I'll fix it today.
1|What about the budget? If we run out of time, can we use the translation agency again?
0|Um, we have about two thousand dollars left, I think, but the agency needs five business days, so practically it's already too late for that.
1|Ah, okay. Never mind then.
0|Let me summarize. English drafts and machine translations by the eighteenth, review by the twenty-first, questions to Tomas on the same day, and everything goes out on the twenty-second by noon.
1|Sounds good to me.
0|If anything slips, we tell the Osaka team early, rather than, you know, surprising them on the last day.
1|Yeah. And I'll talk to Daniel about the script this afternoon, and let you know if there's any problem.
0|Perfect. Thank you, everyone, and, uh, let's catch up again tomorrow if needed.
1|Thanks. Bye.`.split('\n').map((l, i) => ({ segmentId: `s${i}`, speakerId: `speaker_${l[0]}`, sourceLanguage: 'en', originalText: l.slice(2) }));

const params = { apiKey: '', segments: LINES, targetLanguage: 'ja', keyterms: [], meetingContext: '', recentContext: [], enablePromptCaching: false };
const system = batchInstructions('ja');
const user = refineUserText(params);
const chars = LINES.reduce((n, l) => n + l.originalText.length, 0);
console.log(`${LINES.length} 発言・${chars} 文字`);

const PRICE = { 'claude-opus-5-5': [4, 20], 'claude-sonnet-5-5': [2, 10], 'claude-haiku-5-5': [0.1, 0.5], 'gemini-4-hydrogen': [1.5, 7.5], 'gemini-3.5-flash-lite': [0.3, 2.5] };
const EFFORT = { 'claude-opus-5-5': 'medium', 'claude-sonnet-5-5': 'high', 'claude-haiku-5-5': 'medium' };
const THINK = { 'gemini-4-hydrogen': 'LOW', 'gemini-3.5-flash-lite': 'MINIMAL' };
const MAX = 16000;

async function call(model) {
  const t0 = performance.now();
  const claude = model.startsWith('claude');
  const r = claude
    ? await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'x-api-key': key('an_key.txt'), 'anthropic-version': '2026-10-21', 'content-type': 'application/json' },
        body: JSON.stringify({ model, max_tokens: MAX, system, messages: [{ role: 'user', content: user }], output_config: { effort: EFFORT[model] } }),
      })
    : await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST',
        headers: { 'x-goog-api-key': key('gm_key.txt'), 'content-type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text: user }] }],
          generationConfig: { maxOutputTokens: MAX, thinkingConfig: { thinkingLevel: THINK[model] } },
        }),
      });
  const j = await r.json();
  const ms = Math.round(performance.now() - t0);
  if (!r.ok) return { model, status: r.status, ms, error: j.error?.message?.slice(0, 300) };
  const text = claude ? j.content.filter((b) => b.type === 'text').map((b) => b.text).join('') : (j.candidates?.[0]?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? '').join('');
  const inTok = claude ? j.usage.input_tokens : j.usageMetadata.promptTokenCount;
  const thinking = claude ? (j.usage.output_tokens_details?.thinking_tokens ?? null) : (j.usageMetadata.thoughtsTokenCount ?? 0);
  const outTok = claude ? j.usage.output_tokens : (j.usageMetadata.candidatesTokenCount ?? 0) + thinking;
  const got = parseRefined(text);
  const missing = LINES.map((_, i) => i + 1).filter((n) => !got.has(n));
  const [pi, po] = PRICE[model];
  return { model, status: r.status, ms, stop: claude ? j.stop_reason : j.candidates?.[0]?.finishReason, inTok, outTok, thinking, usd: (inTok * pi + outTok * po) / 1e6, missing, translations: LINES.map((l, i) => got.get(i + 1) ?? null) };
}

const [out, ...models] = process.argv.slice(2);
const results = [];
for (const m of models.length ? models : Object.keys(PRICE)) {
  const r = await call(m);
  results.push(r);
  console.log(JSON.stringify({ ...r, translations: undefined }));
}
writeFileSync(out, JSON.stringify({ source: LINES.map((l) => l.originalText), results }, null, 1));
