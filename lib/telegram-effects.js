// Settings in callback_data are integers (speed %, bass in dB, room %).
// The server accepts only these presets or a bounded set of manual values.
export const effects = {
    night: { title: 'Nightcore', speed: 125, bass: 4, room: 12 },
    hyper: { title: 'Hyper', speed: 140, bass: 6, room: 0 },
    slow: { title: 'Slowed + Reverb', speed: 80, bass: 3, room: 45 },
    bass: { title: 'Bass Boost', speed: 100, bass: 9, room: 0 },
    original: { title: 'Original', speed: 100, bass: 0, room: 0 },
};

export function effectFor(value) {
    if (Object.hasOwn(effects, value)) return effects[value];
    if (!/^\d{2,3}\.\d{1,2}\.\d{1,3}$/.test(value)) return null;
    const [speed, bass, room] = value.split('.').map(Number);
    if (speed < 50 || speed > 200 || speed % 5 || bass > 12 || room > 100) return null;
    return { title: '×' + speed / 100 + ' · +' + bass + ' dB · ' + room + '%', speed, bass, room };
}
