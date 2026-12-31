import { describe, expect, it } from "vite-plus/test"
import {
	clampView,
	containedIn,
	fitted,
	type Layout,
	MAX_SCALE,
	panBy,
	zoomAround,
	type ZoomView,
} from "@/guides/zoom-view"

const wide: Layout = {
	frame: { width: 800, height: 400 },
	picture: { width: 800, height: 400 },
}

/** A square picture, with empty room on both sides. */
const square: Layout = {
	frame: { width: 800, height: 400 },
	picture: { width: 400, height: 400 },
}

/** The point of the picture under a point of the frame. */
const under = ({ scale, x, y }: ZoomView, at: { readonly x: number; readonly y: number }) => ({
	x: (at.x - x) / scale,
	y: (at.y - y) / scale,
})

describe("zoomAround", () => {
	it("keeps the point under the pointer in place, zooming in and part of the way out", () => {
		const pointer = { x: 150, y: -80 }
		const point = under(fitted, pointer)
		const near = zoomAround(fitted, 3, pointer, wide)
		const back = zoomAround(near, 2, pointer, wide)

		for (const view of [near, back]) {
			expect(under(view, pointer).x).toBeCloseTo(point.x)
			expect(under(view, pointer).y).toBeCloseTo(point.y)
		}
	})

	it("stops at the fitted size and at the largest one", () => {
		const corner = { x: 400, y: 200 }
		const largest = zoomAround(fitted, 100, corner, wide)

		expect(largest.scale).toBe(MAX_SCALE)
		const smallest = zoomAround(largest, 0.1, { x: -400, y: 0 }, wide)

		expect(smallest.scale).toBe(1)
		expect(smallest.x).toBeCloseTo(0)
		expect(smallest.y).toBeCloseTo(0)
	})
})

describe("panBy", () => {
	it("follows the pointer", () => {
		expect(panBy({ scale: 2, x: 0, y: 0 }, { x: 30, y: -20 }, wide)).toEqual({
			scale: 2,
			x: 30,
			y: -20,
		})
	})

	it("stops where the edge of the picture meets the edge of the frame", () => {
		expect(panBy({ scale: 2, x: 0, y: 0 }, { x: 5000, y: -5000 }, wide)).toEqual({
			scale: 2,
			x: 400,
			y: -200,
		})
	})

	it("leaves a fitted picture where it is", () => {
		expect(panBy(fitted, { x: 50, y: 50 }, wide)).toEqual(fitted)
	})

	it("centers a picture in the direction where it is smaller than the frame", () => {
		const panned = panBy({ scale: 1.5, x: 0, y: 0 }, { x: 50, y: 50 }, square)

		expect(panned).toEqual({ scale: 1.5, x: 0, y: 50 })
	})
})

it("moves a picture back in when its frame shrinks", () => {
	const half = { width: 400, height: 200 }

	expect(clampView({ scale: 2, x: 400, y: 200 }, { frame: half, picture: half })).toEqual({
		scale: 2,
		x: 200,
		y: 100,
	})
})

it("measures a picture as it is drawn whole in its frame", () => {
	expect(containedIn(square.frame, { width: 1000, height: 1000 })).toEqual(square.picture)
	expect(containedIn(wide.frame, { width: 1600, height: 800 })).toEqual(wide.picture)
})
