/** The address fields a client (or contract) carries. */
export interface AddressParts {
    address?: string | null;
    city?: string | null;
    state?: string | null;
    zip?: string | null;
}

const clean = (v: string | null | undefined) => (v ?? '').trim();
/** Whether `part` appears in `text` as a whole word ("WA" is not in "Water St"). */
const has = (text: string, part: string) =>
    new RegExp(`(^|[^a-z0-9])${part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`, 'i').test(text);

/**
 * Street and city only — "4127 N Pearl St, Tacoma" — for chips and other tight
 * spaces. Falls back to city and state when there is no street.
 */
export function shortAddress(a: AddressParts | null | undefined): string {
    if (!a) return '';
    const segments = clean(a.address).split(',').map((s) => s.trim()).filter(Boolean);
    const street = segments[0] ?? '';
    const city = clean(a.city) || (segments[1] ?? '');
    if (street) return [street, city].filter(Boolean).join(', ');
    return [city, clean(a.state)].filter(Boolean).join(', ');
}

/**
 * The whole address on one line — "4127 N Pearl St, Tacoma, WA 98407". Parts
 * already typed into the street field are not repeated.
 */
export function fullAddress(a: AddressParts | null | undefined): string {
    if (!a) return '';
    const street = clean(a.address);
    const city = clean(a.city);
    const region = [clean(a.state), clean(a.zip)].filter((p) => p && !has(street, p)).join(' ');
    return [street, city && !has(street, city) ? city : '', region].filter(Boolean).join(', ');
}
