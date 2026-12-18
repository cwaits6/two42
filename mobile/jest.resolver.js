// The animation library's resolver, which loads its web build under jest, in front of the one the
// preset already sets; `resolver` in the jest config replaces the preset's instead of adding to it.
const preset = require("jest-expo/jest-preset").resolver;
const reanimated = require("react-native-reanimated/jest/resolver");

const presetResolver = preset ? require(preset) : null;

module.exports = (request, options) =>
  reanimated(request, {
    ...options,
    defaultResolver: presetResolver
      ? (path, inner) => presetResolver(path, { ...inner, defaultResolver: options.defaultResolver })
      : options.defaultResolver,
  });
