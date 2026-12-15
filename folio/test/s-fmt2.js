const fs = require('fs');
module.exports = async ({ ev, sleep, waitFor }) => {
  await ev(`__folio.openPaths(['/home/claude/signin/Staff-Signing-In-and-Out-Sheet.docx'])`);
  await waitFor(`__folio.active && /Staff/.test(__folio.active.name)`, 'open'); await sleep(800);
  fs.writeFileSync('/tmp/rt.docx', Buffer.from(await ev(`__folio.active.serialize('docx').then(b=>Array.from(b))`)));
};
