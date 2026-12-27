// Pixels per wheel delta, by `deltaMode`: pixels, lines, pages.
const WHEEL_UNIT_PX = [1, 16, 400]

/** Converts a wheel event's delta into a change in zoom, where 1 doubles the size. Trackpad pinches arrive with `ctrlKey`. */
export const wheelDeltaZoom = (deltaY: number, deltaMode: number, ctrlKey: boolean): number => {
	const rate = ctrlKey ? 0.01 : 0.002

	return -deltaY * (WHEEL_UNIT_PX[deltaMode] ?? 1) * rate
}
