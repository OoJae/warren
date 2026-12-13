// Reduced motion (docs/design-web.md §5.5): remove SMIL animation elements
// from a trusted generator's SVG before it is encoded into an <img>.

const ANIM = /<(animate|animateTransform|animateMotion|set)\b[^>]*?(?:\/>|>[\s\S]*?<\/\1\s*>)/g;

export function still(svg: string): string {
  return svg.replace(ANIM, "");
}
