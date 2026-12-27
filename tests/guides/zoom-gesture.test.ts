import { Array as Arr } from "effect"
import { describe, expect, it } from "vite-plus/test"
import {
	stepZoomGesture,
	ZoomGesture,
	ZoomGestureCommand,
	ZoomGestureEvent,
} from "@/guides/zoom-gesture"

/** The commands that a run of events gives, without the empty ones. */
const commandsOf = (...events: ReadonlyArray<ZoomGestureEvent>) => {
	const commands: Array<ZoomGestureCommand> = []
	let gesture: ZoomGesture = ZoomGesture.Idle()

	for (const event of events) {
		const [next, command] = stepZoomGesture(gesture, event)
		gesture = next
		commands.push(command)
	}

	return Arr.filter(commands, command => !ZoomGestureCommand.$is("None")(command))
}

const pressed = (x: number, id = 1) => ZoomGestureEvent.Pressed({ id, x, y: 0, slop: 4 })

const moved = (x: number, id = 1) => ZoomGestureEvent.Moved({ id, x, y: 0 })

const lifted = ZoomGestureEvent.Lifted({ id: 1 })

const canceled = ZoomGestureEvent.Canceled({ id: 1 })

const clicked = ZoomGestureEvent.Clicked()

const pan = (x: number) => ZoomGestureCommand.Pan({ by: { x, y: 0 } })

const blocked = ZoomGestureCommand.BlockClick()

describe("a click", () => {
	it("goes through after a press that hardly moves", () => {
		expect(commandsOf(pressed(0), moved(4), lifted, clicked)).toEqual([])
	})

	it("is blocked once after a drag", () => {
		expect(commandsOf(pressed(0), moved(10), lifted, clicked, clicked)).toEqual([pan(10), blocked])
	})

	it("is blocked after a drag that ends where it began", () => {
		expect(commandsOf(pressed(0), moved(10), moved(0), lifted, clicked)).toEqual([
			pan(10),
			pan(-10),
			blocked,
		])
	})

	it.each([
		["on the image", pressed(0)],
		["elsewhere", ZoomGestureEvent.PressedElsewhere()],
	])("goes through after a drag that sent none, from a new press %s", (_, press) => {
		expect(commandsOf(pressed(0), moved(10), lifted, press, lifted, clicked)).toEqual([pan(10)])
	})

	it("goes through after a drag the browser canceled", () => {
		expect(commandsOf(pressed(0), moved(10), canceled, clicked)).toEqual([pan(10)])
	})
})

describe("a drag", () => {
	it("needs a press first, and ends with it", () => {
		expect(commandsOf(moved(10), pressed(10), moved(20), lifted, moved(30))).toEqual([pan(10)])
	})

	it("ignores other pointers", () => {
		expect(
			commandsOf(pressed(0), moved(90, 2), moved(10), pressed(50, 2), moved(99, 2), moved(15)),
		).toEqual([pan(10), pan(5)])
	})
})
