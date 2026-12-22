// The attribute names that mean something in an SVG. A model sometimes makes up a name ("center"). A browser passes over it and the
// picture stays the same, so the sticker's reader leaves it out. A name on this list that a sticker may not use is refused instead:
// to leave it out would change the picture (filter, mask), or it loads or runs something (href, on...).
// Leaving out is safe even if a name is missing here, because a drawing is built only from what sticker-check.mjs allows.
// From the attribute and property indexes of SVG 2, SVG 1.1, Filter Effects, Masking, Compositing and SMIL.
const MEANINGFUL = new Set(`
id lang tabindex style autofocus nonce slot part is
x y z width height viewBox preserveAspectRatio transform transform-origin transform-box transform-style translate rotate scale perspective
d points pathLength cx cy r rx ry x1 y1 x2 y2 fx fy fr dx dy textLength lengthAdjust method side spacing startOffset
offset gradientUnits gradientTransform spreadMethod patternUnits patternContentUnits patternTransform
clipPathUnits maskUnits maskContentUnits filterUnits primitiveUnits markerUnits markerWidth markerHeight refX refY orient
in in2 result type mode values operator k1 k2 k3 k4 order kernelMatrix divisor bias targetX targetY edgeMode kernelUnitLength preserveAlpha
surfaceScale diffuseConstant specularConstant specularExponent scale xChannelSelector yChannelSelector stdDeviation radius baseFrequency
numOctaves seed stitchTiles azimuth elevation pointsAtX pointsAtY pointsAtZ limitingConeAngle tableValues slope intercept amplitude exponent
src target download ping rel hreflang referrerpolicy crossorigin media requiredExtensions requiredFeatures systemLanguage externalResourcesRequired
xml:base xml:lang xml:id zoomAndPan contentScriptType contentStyleType
attributeName attributeType begin dur end min max restart repeatCount repeatDur fill calcMode keyTimes keySplines keyPoints from to by path origin additive accumulate
color fill-opacity fill-rule stroke stroke-width stroke-opacity stroke-linecap stroke-linejoin stroke-miterlimit stroke-dasharray stroke-dashoffset
opacity display visibility overflow clip clip-path clip-rule mask mask-type mask-image filter flood-color flood-opacity lighting-color stop-color stop-opacity
marker marker-start marker-mid marker-end paint-order vector-effect shape-rendering text-rendering image-rendering color-interpolation
color-interpolation-filters color-rendering color-profile enable-background mix-blend-mode isolation backdrop-filter animation transition cursor pointer-events will-change
font font-family font-size font-size-adjust font-stretch font-style font-variant font-weight kerning letter-spacing word-spacing line-height
text-anchor text-align text-decoration text-overflow text-indent text-transform dominant-baseline alignment-baseline baseline-shift
glyph-orientation-horizontal glyph-orientation-vertical direction unicode-bidi writing-mode white-space inline-size shape-inside shape-subtract shape-margin shape-padding
__proto__`.trim().split(/\s+/));

// Only an animation has these; on any other element they do nothing. (A look on an animation does nothing either: see sticker-check.mjs.)
export const TIMING = new Set("attributeName attributeType begin dur end repeatCount repeatDur calcMode keyTimes keySplines values from to by additive accumulate".split(" "));

// Every "on..." and every address, in any case and with any prefix: nobody writes one of those by mistake for a look.
const DANGEROUS = /^on|(?:^|:)href$/i;

export const hasMeaning = (name) => MEANINGFUL.has(name) || DANGEROUS.test(name);
