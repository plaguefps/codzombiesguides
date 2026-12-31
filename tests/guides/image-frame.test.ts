import { describe, expect, test } from "vite-plus/test"
import { fitIn, frameOf } from "@/guides/image-frame"

const image = (width: number, height: number) =>
	({ src: "/content/a.webp", width, height }) as const

const wide = image(1920, 960)

const screen = image(1920, 1080)

const upright = image(900, 1200)

describe("a carousel's frame", () => {
	test("takes the shape of its tallest picture, up to 4:3", () => {
		expect(frameOf([wide, wide])).toBe(2)
		expect(frameOf([wide, screen])).toBeCloseTo(16 / 9)
		expect(frameOf([wide, upright])).toBeCloseTo(4 / 3)
	})

	test("is 16:9 where no size is known", () => {
		expect(frameOf([])).toBeCloseTo(16 / 9)
		expect(frameOf([{ src: "/zombies/a.webp" }])).toBeCloseTo(16 / 9)
	})
})

describe("a picture in a frame", () => {
	test("fills one of its own shape", () => {
		expect(fitIn(wide, 2)).toContain("width:100%;margin-block:0%")
	})

	test("is as wide as a taller frame, with even space above and below", () => {
		// In a frame 100 wide and 75 tall it is 50 tall, which leaves 12.5 on either side.
		expect(fitIn(wide, 4 / 3)).toContain("width:100%;margin-block:12.5%")
	})

	test("is as tall as a wider frame", () => {
		// 75 tall at a 3:4 shape is 56.25 wide.
		expect(fitIn(upright, 4 / 3)).toContain("width:56.25%;margin-block:0%")
	})
})
