// Stamps the Worx Voice icon + version info onto the Windows exe (pure JS, no Wine needed).
const fs = require('fs');
const path = require('path');

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return;
  const ResEdit = await import('resedit');
  const R = ResEdit.default || ResEdit;
  const exePath = path.join(context.appOutDir, context.packager.appInfo.productFilename + '.exe');
  const iconPath = path.join(context.packager.projectDir, 'build', 'icon.ico');
  const version = context.packager.appInfo.version;

  const exe = R.NtExecutable.from(fs.readFileSync(exePath));
  const res = R.NtExecutableResource.from(exe);

  // Replace the main icon group
  const iconFile = R.Data.IconFile.from(fs.readFileSync(iconPath));
  const groups = R.Resource.IconGroupEntry.fromEntries(res.entries);
  const target = groups[0] || { id: 1, lang: 1033 };
  R.Resource.IconGroupEntry.replaceIconsForResource(
    res.entries, target.id, target.lang, iconFile.icons.map((i) => i.data)
  );

  // Version info
  const vis = R.Resource.VersionInfo.fromEntries(res.entries);
  const vi = vis[0] || R.Resource.VersionInfo.createEmpty();
  const [maj, min, pat] = version.split('.').map((n) => parseInt(n, 10) || 0);
  vi.setFileVersion(maj, min, pat, 0, 1033);
  vi.setProductVersion(maj, min, pat, 0, 1033);
  vi.setStringValues({ lang: 1033, codepage: 1200 }, {
    ProductName: 'Worx Voice',
    FileDescription: 'Worx Voice - screen recorder and video editor',
    CompanyName: 'Worx Voice',
    LegalCopyright: 'Free software (MIT licence)',
    OriginalFilename: 'Worx Voice.exe',
    InternalName: 'Worx Voice'
  });
  vi.outputToResourceEntries(res.entries);

  res.outputResource(exe);
  fs.writeFileSync(exePath, Buffer.from(exe.generate()));
  console.log('  • exe icon and version info updated');
};
