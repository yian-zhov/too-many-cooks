// The demo's sticker: always the same bouncing blob, in a color made from the request.

const hueOf = (text) => [...text].reduce((sum, c) => (sum * 31 + c.codePointAt(0)) % 360, 7);
const blob = (hue) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><g transform="translate(50 88)"><g><animateTransform attributeName="transform" type="scale" values="1 1; 1.15 0.8; 0.9 1.12; 1 1" keyTimes="0; 0.3; 0.6; 1" dur="0.8s" repeatCount="indefinite"/><g transform="translate(-50 -88)">
<path d="M14 80Q10 22 50 18Q90 22 86 80Q80 90 50 90Q20 90 14 80Z" fill="hsl(${hue}, 95%, 60%)" stroke="#0b0b0f" stroke-width="5" stroke-linejoin="round"/>
<circle cx="36" cy="50" r="9" fill="#fff"/><circle cx="64" cy="50" r="9" fill="#fff"/>
<circle cx="36" cy="51" r="4.5" fill="#0b0b0f"><animate attributeName="cx" values="33;39;33" dur="1.6s" repeatCount="indefinite"/></circle><circle cx="64" cy="51" r="4.5" fill="#0b0b0f"><animate attributeName="cx" values="61;67;61" dur="1.6s" repeatCount="indefinite"/></circle>
<path d="M36 68Q50 82 64 68" fill="none" stroke="#0b0b0f" stroke-width="5" stroke-linecap="round"/></g></g></g></svg>`;

// As public/canned.js plays it.
export const drawDemo = ({ prompt, pace }) => ({ text: blob(hueOf(prompt)), waitMs: 700 * pace, chars: 24, everyMs: 45 * pace });
