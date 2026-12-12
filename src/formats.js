import { Problem } from './config.js';

// Shared by the API and the form. Only the server chooses the final filename.
export const formats = [
  { id: 'auto', label: 'Auto', hint: 'Selects APK, APKS or ZIP to keep every file.' },
  { id: 'apk', label: '.apk', hint: 'One original APK. Requires a standalone release.' },
  {
    id: 'apks',
    label: '.apks',
    hint: 'An archive of APKs for a split APK installer. Excludes releases with OBBs.',
  },
  {
    id: 'xapk',
    label: '.xapk',
    hint: 'A bundle with a manifest, APKs and any OBB data. Use an XAPK installer.',
  },
  { id: 'zip', label: '.zip', hint: 'All original files in a ZIP for manual extraction.' },
];

export function parseFormat(value = 'auto') {
  if (!formats.some((entry) => entry.id === value))
    throw new Problem(400, 'Choose Auto, APK, APKS, XAPK or ZIP.');
  return value;
}

// Resolve immediately after planning, before reserving disk space or pulling data.
export function resolveFormat(requested, files) {
  const choice = parseFormat(requested);
  const obb = files.some((file) => file.role === 'obb');
  if (choice === 'auto') return obb ? 'zip' : files.length === 1 ? 'apk' : 'apks';
  const alternatives = obb ? ['xapk', 'zip'] : ['apks', 'xapk', 'zip'];
  if ((choice === 'apk' && files.length > 1) || (choice === 'apks' && obb)) {
    const error = new Problem(
      422,
      obb
        ? 'This release includes OBB data. Choose XAPK or ZIP to keep the complete app.'
        : 'Google Play supplies this release as multiple APKs. Choose APKS, XAPK or ZIP to keep all splits.',
    );
    error.alternatives = alternatives;
    throw error;
  }
  return choice;
}

// Only include selected public metadata. The provider's internal manifest, session
// and signed delivery information must never be put in a downloaded archive.
export function xapkLayout(files, release, name) {
  const id = release.package;
  const entries = [];
  const apks = [];
  const expansions = [];
  const ids = new Set(['base']);
  for (const file of files) {
    let target = file.name;
    if (file.role === 'obb') {
      target = 'Android/obb/' + id + '/' + file.name;
      expansions.push({ file: target, install_location: 'EXTERNAL_STORAGE', install_path: target });
    } else if (file.role === 'base') {
      target = id + '.apk';
      apks.unshift({ file: target, id: 'base' });
    } else {
      const split = file.split || file.name.slice('split_'.length, -'.apk'.length);
      if (typeof split !== 'string' || !/^[\w.-]+$/.test(split) || ids.has(split))
        throw new Problem(502, 'Invalid XAPK split identifier. Try ZIP for the original files.');
      ids.add(split);
      apks.push({ file: target, id: split });
    }
    entries.push({ source: file.name, target });
  }
  if (new Set(entries.map((entry) => entry.target.toLowerCase())).size !== entries.length)
    throw new Problem(502, 'Conflicting XAPK file names. Try ZIP for the original files.');
  return {
    entries,
    manifest: {
      xapk_version: 2,
      package_name: id,
      name: name || id,
      version_code: String(release.version_code),
      version_name: String(release.version_name || release.version_code),
      total_size: files.reduce((total, f) => total + f.size, 0),
      split_apks: apks,
      split_configs: apks.slice(1).map((entry) => entry.id),
      expansions,
    },
  };
}
