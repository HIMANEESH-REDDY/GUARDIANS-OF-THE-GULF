/** Decorative local animation only; no geographic coordinates or observed motion. */
export function studioMotion(time: number, displayLength: number, amount: number) {
  const t = Number.isFinite(time) ? Math.max(0,time) : 0;
  const gain = Number.isFinite(amount) ? Math.max(0,Math.min(1,amount)) : 0;
  const length = Number.isFinite(displayLength) ? Math.max(1,Math.min(300,displayLength)) : 100;
  return {
    heave: gain * .18 * Math.sin(t*.9),
    sway: gain * Math.min(.65,length*.003) * Math.sin(t*.45),
    roll: gain * .012 * Math.sin(t*.8),
    pitch: gain * .004 * Math.sin(t*.65),
  };
}
export function approachMotion(current: number, enabled: boolean, delta: number) {
  const dt=Number.isFinite(delta)?Math.max(0,Math.min(.05,delta)):0;
  const target=enabled?1:0;
  const next=current+(target-current)*(1-Math.exp(-5*dt));
  return Math.abs(next-target)<.001?target:next;
}
