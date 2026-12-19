/**
 * The dashboard's backdrop: a dark radial base, slow-drifting pools of accent
 * light, a faint technical grid and film grain. Purely decorative — hidden
 * from assistive tech, ignores the pointer, and only drawn in dark mode
 * (styles in globals.css under "AMBIENT DEPTH").
 */
export function AmbientBackground() {
    return (
        <div aria-hidden="true" className="ad-ambient">
            <div className="ad-ambient__blob ad-ambient__blob--primary" />
            <div className="ad-ambient__blob ad-ambient__blob--left" />
            <div className="ad-ambient__blob ad-ambient__blob--right" />
            <div className="ad-ambient__blob ad-ambient__blob--bottom" />
            <div className="ad-ambient__grid" />
            <div className="ad-ambient__noise" />
        </div>
    );
}
