// https://liquidglassdesign.com/ja/blog/liquid-glass-css-svg
// Each reusable map encodes the inward normal of a rounded rectangle, weighted
// by (1 - inset / bezel)². The PNGs are precomputed to keep canvas work off scroll.
import bar from '../assets/glass/bar.png?inline';
import pill from '../assets/glass/pill.png?inline';
import panel from '../assets/glass/panel.png?inline';
import button from '../assets/glass/button.png?inline';
import rail from '../assets/glass/rail.png?inline';

const brands = (navigator as Navigator & {userAgentData?: {brands: {brand:string}[]}}).userAgentData?.brands;
export const supportsGlassRefraction = (brands?.some(({brand}) => brand === 'Chromium') ??
  /(?:Chrom(?:e|ium)|Edg)\//.test(navigator.userAgent)) &&
  typeof CSS !== 'undefined' && CSS.supports('backdrop-filter', 'url(#glass-bar)');

const profiles = [
  {name:'bar', map:bar, scale:1.4}, {name:'pill', map:pill, scale:1.55},
  {name:'panel', map:panel, scale:1.35}, {name:'button', map:button, scale:1.8},
  {name:'rail', map:rail, scale:1.3},
];

export default function GlassFilters() {
  return <svg aria-hidden="true" focusable="false" width="0" height="0" style={{position:'absolute', pointerEvents:'none'}}>
    <defs>{profiles.map(({name, map, scale}) =>
      <filter primitiveUnits="objectBoundingBox" key={name} id={'glass-' + name} x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
        <feImage href={map} x="0" y="0" width="100%" height="100%" preserveAspectRatio="none" result="rim"/>
        <feDisplacementMap in="SourceGraphic" in2="rim" scale={scale} xChannelSelector="R" yChannelSelector="G"/>
      </filter>
    )}</defs>
  </svg>;
}
