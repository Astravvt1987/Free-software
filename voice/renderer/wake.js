(function (root) {
  const ALIASES = { jarvis: ['travis', 'jervis', 'jarvas', 'garvis', 'jarvus', 'jarves', 'jarvice', 'jarvise'] };
  function lev(a, b) {
    const m = a.length, n = b.length; if (!m) return n; if (!n) return m;
    let prev = Array.from({ length: n + 1 }, (_, i) => i);
    for (let i = 1; i <= m; i++) {
      const cur = [i];
      for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[n];
  }
  function tolerance(len) { return len >= 7 ? 2 : len >= 4 ? 1 : 0; }
  function tokens(text) { const out = []; const re = /[A-Za-z0-9']+/g; let m; while ((m = re.exec(text))) out.push({ w: m[0].toLowerCase().replace(/'/g, ''), end: m.index + m[0].length }); return out; }
  // Looks for the wake word within the first few words. Returns { found, rest }.
  function findWake(text, wake) {
    const t = tokens(text), w = tokens(wake).map((x) => x.w);
    if (!w.length || !t.length) return { found: false, rest: '' };
    const alias = (ALIASES[w.join(' ')] || []);
    for (let i = 0; i < Math.min(4, t.length); i++) {
      if (i + w.length > t.length) break;
      const seg = t.slice(i, i + w.length).map((x) => x.w);
      const joined = seg.join(''), target = w.join('');
      const ok = joined === target || alias.includes(joined) || lev(joined, target) <= tolerance(target.length);
      if (ok) {
        const rest = text.slice(t[i + w.length - 1].end).replace(/^[\s,.:;!?\-–]+/, '').trim();
        return { found: true, rest };
      }
    }
    return { found: false, rest: '' };
  }
  const YES = /^(yes|yeah|yep|yup|sure|ok|okay|go ahead|do it|please do|confirm|correct|affirmative|that's right|go on)\b/i;
  const NO = /^(no|nope|nah|don't|do not|cancel|stop|negative|never mind|nevermind|leave it)\b/i;
  function yesNo(text) { const t = text.trim().replace(/^[^a-z]+/i, ''); if (YES.test(t)) return true; if (NO.test(t)) return false; return null; }
  // Whisper invents text from silence and noise. Drop the usual suspects.
  function cleanTranscript(text) {
    let t = String(text || '').replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*/g, ' ').replace(/\s+/g, ' ').trim();
    if (!/[a-z0-9]/i.test(t)) return '';
    if (/^(you|thank you\.?|thanks for watching\.?|bye\.?|\.+|uh|um|hmm|oh|mm)$/i.test(t.replace(/[!?]/g, ''))) return '';
    return t;
  }
  const api = { findWake, yesNo, cleanTranscript, lev };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Wake = api;
})(typeof self !== 'undefined' ? self : this);
