import '../styles/brand.css';

export interface BrandProps {
    /** The surface behind the brand, not the color of its lettering. */
    variant?: 'light' | 'dark';
    className?: string;
}

export function Brand({ variant = 'light', className = '' }: BrandProps) {
    return <span className={`xpulse-brand xpulse-brand--${variant} ${className}`.trim()}>
        <svg className="xpulse-brand-mark" width="40" height="40" viewBox="0 0 40 40" fill="none" aria-hidden="true" focusable="false">
            <rect className="xpulse-brand-tile" width="40" height="40" rx="11" />
            <path className="xpulse-brand-letter" d="M8.5 9h6.9l16.1 22h-6.9L8.5 9Zm16.7 0h6.3L14.8 31H8.5L25.2 9Z" />
            <path className="xpulse-brand-cut" d="M7 21h7l2.8-5.5 5 10 3.2-6H33" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span className="xpulse-brand-name">X-Pulse</span>
    </span>;
}
