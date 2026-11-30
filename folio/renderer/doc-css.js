// Shared document stylesheet (also used by main.js for PDF export / printing).
const fs = require('fs');
const path = require('path');
module.exports = fs.readFileSync(path.join(__dirname, 'doc.css'), 'utf8');
