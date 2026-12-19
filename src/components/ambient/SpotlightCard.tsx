"use client";

import { useRef, useState, type HTMLAttributes, type ReactNode } from "react";
import { cn } from "@/lib/utils";

interface Props extends HTMLAttributes<HTMLDivElement> {
    children: ReactNode;
    /** Lift the shadow on hover (for cards that can be clicked). */
    interactive?: boolean;
}

/**
 * A glass card with a soft accent glow that follows the cursor. The glow is
 * decoration only; the card is fully usable without it (touch, keyboard).
 */
export function SpotlightCard({ children, className, interactive = false, ...rest }: Props) {
    const ref = useRef<HTMLDivElement>(null);
    const [spot, setSpot] = useState({ x: 0, y: 0, on: false });

    return (
        <div
            ref={ref}
            {...rest}
            onMouseMove={(e) => {
                const r = ref.current?.getBoundingClientRect();
                if (r) setSpot({ x: e.clientX - r.left, y: e.clientY - r.top, on: true });
            }}
            onMouseLeave={() => setSpot((s) => ({ ...s, on: false }))}
            className={cn("ad-card overflow-hidden", interactive && "ad-card--interactive", className)}
        >
            <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 transition-opacity duration-300"
                style={{
                    opacity: spot.on ? 1 : 0,
                    background: `radial-gradient(300px circle at ${spot.x}px ${spot.y}px, rgb(var(--accent) / 0.13), transparent 70%)`,
                }}
            />
            <div className="relative">{children}</div>
        </div>
    );
}
