// Each picker describes an existing upstream APK. Changing settings filters
// releases. It never relabels or rebuilds a binary for a different processor.
export function matchingBuilds(builds, variant, androidVersions) {
  const android = parseFloat(androidVersions[variant.sdk]);
  return builds.filter(
    (b) =>
      (b.minSdk ? b.minSdk <= variant.sdk : b.minAndroid <= android) &&
      (!b.abis.length || b.abis.includes(variant.arch)),
  );
}

export function safeApk(file, id) {
  if (id === 'com.garena.game.ffi')
    return file.url === 'https://dl-tata.freefireind.in/live/package/FreeFireIndia.apk';
  return (
    Number.isSafeInteger(file.versionCode) &&
    file.url === 'https://f-droid.org/repo/' + id + '_' + file.versionCode + '.apk'
  );
}

export function asPlan(build, source) {
  return {
    ...build,
    source,
    direct: true,
    auto: 'apk',
    formats: ['apk'],
    expires: Date.now() + 10 * 60_000,
    parts: 1,
    files: [{ name: build.url.split('/').pop(), size: build.size, sizeLabel: build.sizeLabel }],
  };
}
