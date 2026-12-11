// ブラウザ内蔵翻訳（Phase 2 / Step 7-C）を、本物の画面と記録の経路で確かめる（record_mock.js の偽物の通信を使う）。
// Chrome の Translator はページの中で偽物にする（言語のデータの有無と、クリックの中かどうかを再現する）。
// 1. 方式を「ブラウザ内蔵」にした画面（仮訳のみ・翻訳の質は選べない）
// 2. 記録中、言語のデータがない組み合わせは「翻訳の準備」の帯（ボタンつき）。押すとダウンロードし、次の発言から訳す。仕上げはしない
// 3. 外部に送らない（Anthropic・Google に通信しない）。CSP の違反・例外がない
// 4. Translator がないブラウザでは、方式の選択肢が選べず、理由が出る
// 5. （本物）偽物を入れずに、このヘッドレス Chrome の Translator で 1 文を訳す（使えなければ飛ばす）
// 実行: npm run build → npx wrangler dev --port 8789 → node tests/e2e/step7c_browser_ui.mjs
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CSP_COLLECTOR, SETTINGS_KEY, baseSettings, createChecker, openBrowser, sleep } from './browser.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const TRANSCRIBING = '● 文字起こし中';
const EL_KEY = 'sk_e2e_fake_elevenlabs_key';

// 偽物の Translator: ダウンロード済みの組み合わせ以外は、クリックの中（navigator.userActivation.isActive）でしか作れない
const FAKE_TRANSLATOR = `(() => {
  const T = (window.__tr = { installed: new Set(), creates: [], translates: [] });
  const named = (name, message) => Object.assign(new Error(message ?? name), { name });
  const fake = {
    async availability({ sourceLanguage, targetLanguage }) {
      const k = sourceLanguage + '>' + targetLanguage;
      return T.installed.has(k) ? 'available' : 'downloadable';
    },
    create({ sourceLanguage, targetLanguage, monitor }) {
      const k = sourceLanguage + '>' + targetLanguage;
      const allowed = T.installed.has(k) || navigator.userActivation.isActive;
      T.creates.push({ k, allowed });
      let progress = null;
      monitor?.({ addEventListener: (_t, l) => (progress = l) });
      return (async () => {
        await new Promise((r) => setTimeout(r, 50));
        if (!allowed) throw named('NotAllowedError', 'Requires a user gesture');
        progress?.(Object.assign(new Event('downloadprogress'), { loaded: 1 }));
        T.installed.add(k);
        return { async translate(text) { T.translates.push({ k, text }); return '内蔵訳: ' + text; } };
      })();
    },
  };
  Object.defineProperty(window, 'Translator', { value: fake, configurable: true, writable: true });
})();`;
const NO_TRANSLATOR = `Object.defineProperty(window, 'Translator', { value: undefined, configurable: true, writable: true });`;

const { check, fail, finish } = createChecker();

const settingsJson = (over = {}) =>
  JSON.stringify(
    JSON.stringify(
      baseSettings({
        apiKeys: { elevenLabsApiKey: EL_KEY, anthropicApiKey: '', geminiApiKey: '' },
        translationMode: 'haiku_opus',
        translationProvider: 'browser',
        targetLanguage: 'ja',
        audio: { micEnabled: false, echoCancellation: true, vadEnabled: false, thresholdDb: -45, preRollMs: 400, hangoverMs: 800 },
        ...over,
      })
    )
  );

async function setup(b, scripts) {
  for (const source of scripts) await b.cdp('Page.addScriptToEvaluateOnNewDocument', { source });
  await b.navigate();
  await b.ev(`localStorage.clear(); localStorage.setItem('${SETTINGS_KEY}', ${settingsJson()}); localStorage.setItem('meeting-translator.skipCaptureGuide.v2', '1'); true`);
  await b.navigate();
  await b.waitFor(`!document.getElementById('btn-settings').disabled`, 15_000, '主タブ');
}

// ================================================================ 1〜3. 偽物の Translator
{
  const b = await openBrowser({ extraArgs: ['--autoplay-policy=no-user-gesture-required'] });
  const { cdp, ev, waitFor, requests, exceptions } = b;
  const click = (id) => ev(`document.getElementById('${id}').click(); true`);
  /** クリックの扱いにしないで評価する（記録中の発言は利用者の操作ではない） */
  const evNoGesture = async (expression) =>
    (await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: false })).result?.result?.value;
  const banner = (key) => ev(`(() => { const e = document.querySelector('#banners [data-key="${key}"]'); return e ? { text: e.textContent, kind: e.className, action: e.querySelector('.banner-action')?.textContent ?? null } : null; })()`);
  const say = async (t, speaker = 'speaker_0') => {
    check(`発言を送る: ${t.slice(0, 30)}`, await evNoGesture(`window.__fake.say(${JSON.stringify(t)}, 'eng', '${speaker}')`));
    await sleep(500);
  };
  try {
    await setup(b, [readFileSync(join(HERE, 'record_mock.js'), 'utf8'), CSP_COLLECTOR, FAKE_TRANSLATOR]);

    console.log('\n--- 1. 画面');
    const title = await ev(`document.getElementById('btn-translation').title`);
    check('翻訳のボタンの説明: ブラウザ内蔵翻訳・仮訳のみ（仕上げありを選んでいても）', title.includes('ブラウザ内蔵翻訳') && title.includes('仮訳のみ'), title);
    const note = await ev(`document.getElementById('translation-note').textContent`);
    check('会議の情報の行: ブラウザ内蔵翻訳・仮訳のみ', note.includes('ブラウザ内蔵翻訳') && note.includes('仮訳のみ'), note);
    check('キーがなくても「翻訳のキーを追加する」を出さない', await ev(`(() => { const e = document.getElementById('ready-add-translation'); return !e || e.hidden || e.closest('[hidden]') !== null; })()`));
    await click('btn-settings');
    await waitFor(`document.getElementById('settings-dialog').open`, 5_000, '設定画面');
    const st = await ev(`({
      provider: document.getElementById('set-provider').value,
      browserDisabled: document.querySelector('#set-provider option[value="browser"]').disabled,
      label: document.querySelector('#set-provider option[value="browser"]').textContent,
      note: document.getElementById('set-provider-note').textContent,
      nokey: document.getElementById('set-provider-nokey').textContent,
      qualityDisabled: document.getElementById('set-quality').disabled,
      qualityNote: document.getElementById('set-quality-browser').textContent,
    })`);
    check('設定: 方式はブラウザ内蔵・選べる', st.provider === 'browser' && !st.browserDisabled && st.label.includes('ブラウザ内蔵'), JSON.stringify(st));
    check('設定: 説明（キー・費用なし・仮訳だけ・用語集を使わない・ダウンロード）', ['キーも費用も要りません', '仮訳だけ', '用語集', 'ダウンロード'].every((w) => st.note.includes(w)), st.note);
    check('設定: キーがないという案内は出さない', st.nokey === '');
    check('設定: 翻訳の質は選べない（理由つき）', st.qualityDisabled && st.qualityNote.includes('仮訳だけ'));
    await ev(`document.getElementById('set-provider').value = 'anthropic'; document.getElementById('set-provider').dispatchEvent(new Event('change')); true`);
    check('設定: Claude に戻すと翻訳の質を選べる', !(await ev(`document.getElementById('set-quality').disabled`)) && (await ev(`document.getElementById('set-quality-browser').textContent`)) === '');
    await click('settings-cancel');

    console.log('\n--- 2. 記録と準備');
    await click('btn-record');
    await waitFor(`document.getElementById('conn-status').textContent === '${TRANSCRIBING}'`, 15_000, '文字起こしの開始');
    // 直前のクリックの扱い（数秒続く）が切れるのを待つ（記録中の発言は操作の外で訳す）
    // ev はクリックの扱い（userGesture）で評価するので、ここではクリックの扱いにしない評価で待つ
    {
      const t0 = Date.now();
      while ((await evNoGesture(`navigator.userActivation.isActive`)) && Date.now() - t0 < 15_000) await sleep(300);
      check('クリックの扱いが切れた', !(await evNoGesture(`navigator.userActivation.isActive`)));
    }
    await say('Hello everyone, thank you for joining the planning meeting today.');
    await waitFor(`!!document.querySelector('#banners [data-key="tr-prepare"]')`, 5_000, '準備の帯');
    const b1 = await banner('tr-prepare');
    check('準備の帯: 黄・ボタンつき・記録は続くと書く', b1.kind.includes('banner-warn') && b1.action === '翻訳の準備（ダウンロード）' && b1.text.includes('en → ja') && b1.text.includes('記録は続いています'), JSON.stringify(b1));
    check('準備の帯: 自動ではダウンロードしない（ボタンの前は create を呼ばない）', (await ev(`window.__tr.creates.length`)) === 0);
    check('仮訳の失敗の帯は重ねて出さない', (await banner('tr-draft')) === null);
    const err1 = await ev(`[...document.querySelectorAll('#timeline .seg.tr.st-error .err-ind')].map((e) => e.title)`);
    check('準備の前の発言: 訳さず、理由（準備がまだ）を示す', err1.length >= 1 && err1.every((t) => t.includes('準備') && t.includes('en → ja')), JSON.stringify(err1));
    await say('The second sentence is still recorded while waiting.');
    check('準備を待つ間も create を呼ばない', (await ev(`window.__tr.creates.length`)) === 0);
    check('記録は続いている', (await ev(`document.getElementById('conn-status').textContent`)) === TRANSCRIBING);

    await ev(`document.querySelector('#banners [data-key="tr-prepare"] .banner-action').click(); true`);
    await waitFor(`(document.querySelector('#banners [data-key="tr-prepare"]')?.textContent ?? '').includes('準備ができました')`, 5_000, '準備の完了');
    check('ボタン: クリックの中で create を呼んでダウンロード', (await ev(`window.__tr.creates.at(-1).allowed`)) === true);
    await say('After the setup this sentence should be translated by the browser.', 'speaker_1');
    await waitFor(`[...document.querySelectorAll('#timeline .cell-trans')].some((c) => c.textContent.includes('内蔵訳: After the setup'))`, 5_000, '内蔵の訳文');
    check('準備のあとは訳す（原文だけを渡す）', (await ev(`window.__tr.translates.at(-1).text`)) === 'After the setup this sentence should be translated by the browser.');
    await sleep(800);
    check('仕上げはしない（精製中にならない）', !(await ev(`[...document.querySelectorAll('#timeline .cell-trans')].some((c) => /精製中/.test(c.textContent))`)));

    await click('btn-record');
    await waitFor(`document.getElementById('btn-record').textContent === '● 記録開始' && !document.getElementById('btn-record').disabled`, 30_000, '停止');

    console.log('\n--- 3. 送信先・CSP・例外');
    check('Anthropic・Google の API に通信しない（偽物の fetch も呼ばない）', (await ev(`window.__fake.anth.length + window.__fake.gm.length`)) === 0);
    check('本物の外部 API にも通信しない', !requests.some((u) => /anthropic\.com|googleapis\.com|elevenlabs\.io/.test(u)), requests.filter((u) => !u.startsWith('http://localhost')).join(' '));
    check('CSP の違反がない', (await ev(`window.__csp.length`)) === 0, JSON.stringify(await ev(`window.__csp`)));
    check('ページの例外がない', exceptions.length === 0, exceptions.join(' | '));
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e));
  } finally {
    await b.close();
  }
}

// ================================================================ 4. Translator がないブラウザ
{
  const b = await openBrowser();
  const { ev, waitFor, exceptions } = b;
  try {
    console.log('\n--- 4. Translator がないブラウザ');
    await setup(b, [NO_TRANSLATOR]);
    const note = await ev(`document.getElementById('translation-note').textContent`);
    check('保存された方式がブラウザ内蔵でも、使えないことを示す（原文のみ）', note.includes('使えません'), note);
    check('翻訳のボタンの説明も、使えないことを示す', (await ev(`document.getElementById('btn-translation').title`)).includes('使えません'));
    await ev(`document.getElementById('btn-settings').click(); true`);
    await waitFor(`document.getElementById('settings-dialog').open`, 5_000, '設定画面');
    const opt = await ev(`({ disabled: document.querySelector('#set-provider option[value="browser"]').disabled, label: document.querySelector('#set-provider option[value="browser"]').textContent, nokey: document.getElementById('set-provider-nokey').textContent })`);
    check('設定: 方式の選択肢は選べず、使えないと書く', opt.disabled && opt.label.includes('このブラウザでは使えません'), JSON.stringify(opt));
    check('設定: 選んだままなら理由（時点つき）', opt.nokey.includes('2026'), opt.nokey);
    check('ページの例外がない', exceptions.length === 0, exceptions.join(' | '));
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e));
  } finally {
    await b.close();
  }
}

// ================================================================ 5. 本物の Translator（このヘッドレス Chrome）
{
  const b = await openBrowser({ extraArgs: ['--autoplay-policy=no-user-gesture-required'] });
  const { ev, waitFor, exceptions } = b;
  try {
    console.log('\n--- 5. 本物の Translator');
    await setup(b, [readFileSync(join(HERE, 'record_mock.js'), 'utf8')]);
    const has = await ev(`typeof window.Translator?.create === 'function'`);
    if (!has) {
      console.log('SKIP このブラウザに Translator がない');
    } else {
      await ev(`document.getElementById('btn-record').click(); true`);
      await waitFor(`document.getElementById('conn-status').textContent === '${TRANSCRIBING}'`, 15_000, '文字起こしの開始');
      await ev(`window.__fake.say('Good morning, everyone.', 'eng', 'speaker_0')`);
      // ヘッドレスではクリックなしでも作れることがある。準備の帯が出たらボタンを押す
      const t0 = Date.now();
      let translated = '';
      while (Date.now() - t0 < 60_000) {
        if (await ev(`!!document.querySelector('#banners [data-key="tr-prepare"] .banner-action')`)) {
          await ev(`document.querySelector('#banners [data-key="tr-prepare"] .banner-action').click(); true`);
          // ダウンロードが終わる（準備ができました）まで待ってから、次の発言を流す
          await waitFor(`(document.querySelector('#banners [data-key="tr-prepare"]')?.textContent ?? '').includes('準備ができました')`, 120_000, '本物の準備の完了');
          await ev(`window.__fake.say('Thank you for coming today.', 'eng', 'speaker_1')`);
        }
        translated = await ev(`[...document.querySelectorAll('#timeline .seg.tr.st-draft_ready')].map((c) => c.textContent).join(' | ')`);
        if (/[ぁ-んァ-ン一-龯]/.test(translated)) break;
        await sleep(500);
      }
      const bannersNow = await ev(`[...document.querySelectorAll('#banners [data-key]')].map((x) => x.dataset.key + ':' + x.textContent).join(' / ')`);
      const trs = await ev(`[...document.querySelectorAll('#timeline .seg.tr')].map((c) => c.className + '=' + c.textContent + '(' + (c.querySelector('.err-ind')?.title ?? '') + ')').join(' | ')`);
      check('本物の Translator で英語の発言が日本語に訳される', /[ぁ-んァ-ン一-龯]/.test(translated), translated + ' // banners: ' + bannersNow + ' // segs: ' + trs);
      await ev(`document.getElementById('btn-record').click(); true`);
      await sleep(1500);
      check('ページの例外がない', exceptions.length === 0, exceptions.join(' | '));
    }
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e));
  } finally {
    await b.close();
  }
}
finish();
