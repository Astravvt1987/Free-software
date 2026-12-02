// Settings, data (notes, to-dos, reminders, usage) and the API key, kept in the user's profile folder.
const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  brain: 'claude',               // 'claude' | 'ollama'
  claudeModel: 'claude-sonnet-5-5',
  ollamaUrl: 'http://127.0.0.1:11434',
  ollamaModel: 'qwen2.5:7b',
  assistantName: 'Jarvis',
  wakeWord: 'jarvis',
  wakeEnabled: true,
  followUpSeconds: 10,
  sttModel: 'whisper-tiny.en',
  voiceName: '',
  rate: 1,
  micId: '',
  folders: [],                   // filled in on first run
  dailyTokenCap: 300000,
  closeToTray: true, startWithWindows: false,
  searchUrl: 'https://www.google.com/search?q=',
  userName: ''
};

class Store {
  constructor(dir, safeStorage, defaultFolders = []) {
    this.dir = dir;
    this.safe = safeStorage;
    fs.mkdirSync(dir, { recursive: true });
    this.settingsFile = path.join(dir, 'settings.json');
    this.dataFile = path.join(dir, 'data.json');
    this.keyFile = path.join(dir, 'claude.key');
    this.settings = { ...DEFAULTS, ...this._read(this.settingsFile, {}) };
    if (!this.settings.folders || !this.settings.folders.length) this.settings.folders = defaultFolders;
    this.data = { notes: [], todos: [], reminders: [], usage: { date: '', input: 0, output: 0 }, ...this._read(this.dataFile, {}) };
  }
  _read(f, fallback) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fallback; } }
  _write(f, v) { fs.writeFileSync(f, JSON.stringify(v, null, 2)); }
  saveSettings(patch) { this.settings = { ...this.settings, ...patch }; this._write(this.settingsFile, this.settings); return this.settings; }
  saveData() { this._write(this.dataFile, this.data); }

  // The API key is encrypted with the Windows account (DPAPI) through Electron's safeStorage.
  setKey(key) {
    if (!key) { try { fs.unlinkSync(this.keyFile); } catch { /* nothing to remove */ } return; }
    if (this.safe && this.safe.isEncryptionAvailable()) fs.writeFileSync(this.keyFile, this.safe.encryptString(key));
    else fs.writeFileSync(this.keyFile, 'plain:' + Buffer.from(key).toString('base64'), { mode: 0o600 });
  }
  getKey() {
    try {
      const buf = fs.readFileSync(this.keyFile);
      const s = buf.toString('latin1');
      if (s.startsWith('plain:')) return Buffer.from(s.slice(6), 'base64').toString('utf8');
      return this.safe.decryptString(buf);
    } catch { return ''; }
  }
  hasKey() { return !!this.getKey(); }

  today() { return new Date().toISOString().slice(0, 10); }
  addUsage(i, o) {
    const u = this.data.usage;
    if (u.date !== this.today()) { u.date = this.today(); u.input = 0; u.output = 0; }
    u.input += i || 0; u.output += o || 0; this.saveData();
  }
  usageToday() {
    const u = this.data.usage;
    if (u.date !== this.today()) return { input: 0, output: 0, total: 0 };
    return { input: u.input, output: u.output, total: u.input + u.output };
  }
  nextId(list) { return list.reduce((m, x) => Math.max(m, x.id || 0), 0) + 1; }
}
module.exports = { Store, DEFAULTS };
