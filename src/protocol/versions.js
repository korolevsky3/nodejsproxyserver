"use strict";

const FALLBACK_PROTOCOL_VERSIONS = new Map([
  [47, ["1.8.9", "1.8"]],
  [107, ["1.9"]],
  [108, ["1.9.1"]],
  [109, ["1.9.2"]],
  [110, ["1.9.4", "1.9.3"]],
  [210, ["1.10.2", "1.10"]],
  [315, ["1.11"]],
  [316, ["1.11.2", "1.11.1"]],
  [335, ["1.12"]],
  [338, ["1.12.1"]],
  [340, ["1.12.2"]],
  [393, ["1.13"]],
  [401, ["1.13.1"]],
  [404, ["1.13.2"]],
  [477, ["1.14"]],
  [480, ["1.14.1"]],
  [485, ["1.14.2"]],
  [490, ["1.14.3"]],
  [498, ["1.14.4"]],
  [573, ["1.15"]],
  [575, ["1.15.1"]],
  [578, ["1.15.2"]],
  [735, ["1.16"]],
  [736, ["1.16.1"]],
  [751, ["1.16.2"]],
  [753, ["1.16.3"]],
  [754, ["1.16.5", "1.16.4"]],
  [755, ["1.17"]],
  [756, ["1.17.1"]],
  [757, ["1.18.1", "1.18"]],
  [758, ["1.18.2"]],
  [759, ["1.19"]],
  [760, ["1.19.2", "1.19.1"]],
  [761, ["1.19.3"]],
  [762, ["1.19.4"]],
  [763, ["1.20.1", "1.20"]],
  [764, ["1.20.2"]],
  [765, ["1.20.4", "1.20.3"]],
  [766, ["1.20.6", "1.20.5"]],
  [767, ["1.21.1", "1.21"]],
  [768, ["1.21.3", "1.21.2"]],
  [769, ["1.21.4"]],
  [770, ["1.21.5"]],
  [771, ["1.21.6"]],
  [772, ["1.21.8", "1.21.7"]],
  [773, ["1.21.10", "1.21.9"]],
  [774, ["1.21.11"]]
]);

function versionLabelFromAliases(aliases) {
  const unique = [...new Set((aliases || []).filter(Boolean))];
  if (unique.length === 0) {
    return null;
  }

  const sorted = unique.sort(compareMinecraftVersions).reverse();
  return sorted.length === 1 ? sorted[0] : `${sorted[0]} -> ${sorted[sorted.length - 1]}`;
}

function fallbackProtocolVersionLabel(protocol) {
  return versionLabelFromAliases(FALLBACK_PROTOCOL_VERSIONS.get(protocol)) || `protocol ${protocol}`;
}

function compareMinecraftVersions(a, b) {
  return String(a).localeCompare(String(b), undefined, {
    numeric: true,
    sensitivity: "base"
  });
}

module.exports = {
  fallbackProtocolVersionLabel,
  versionLabelFromAliases,
  compareMinecraftVersions
};
