import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { type Control, type ControlEnd, type ControlEvent, controlHref, controlReduce, pictureOf } from "./control.ts";

/** t10-sandbox keeps the browser for a person this long after their connection drops. */
const COME_BACK_MS = 28_000;
const AGAIN_MS = 1_000;

export type Picture = { src: string; width: number; height: number };

/**
 * The connection by which a person holds a conversation's browser. A dropped one is made again while t10-sandbox still
 * keeps the browser for them. `onEnd` runs once per hold, with why.
 */
export function useControl(sessionId: string, simulate: boolean, onEnd: (reason: ControlEnd) => void) {
	const [control, dispatch] = useReducer(controlReduce, { phase: "off" } as Control);
	const [picture, setPicture] = useState<Picture>();
	const socket = useRef<WebSocket>();
	const stop = useRef<() => void>();
	const shown = useRef<string>();
	const ended = useRef(onEnd);
	ended.current = onEnd;

	const show = useCallback((next: Picture | undefined) => {
		const last = shown.current;
		shown.current = next?.src;
		setPicture(next);
		// After the next picture is drawn, so the old one never goes blank.
		if (last !== undefined) setTimeout(() => URL.revokeObjectURL(last), 1_000);
	}, []);

	const take = useCallback(() => {
		stop.current?.();
		let over = false;
		let held = false;
		let lostAt = 0;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const finish = (reason: ControlEnd) => {
			if (over) return;
			over = true;
			clearTimeout(timer);
			socket.current?.close();
			socket.current = undefined;
			dispatch({ type: "end", reason });
			show(undefined);
			ended.current(reason);
		};
		const connect = () => {
			const ws = new WebSocket(controlHref(sessionId, simulate, location.origin));
			ws.binaryType = "arraybuffer";
			socket.current = ws;
			ws.onmessage = (message: MessageEvent<string | ArrayBuffer>) => {
				if (over || socket.current !== ws) return;
				if (typeof message.data !== "string") {
					const got = pictureOf(message.data);
					if (got !== undefined) show({ src: URL.createObjectURL(got.jpeg), width: got.width, height: got.height });
					return;
				}
				const event = JSON.parse(message.data) as ControlEvent;
				if (event.type === "end") return finish(event.reason);
				if (event.type === "taken") {
					held = true;
					lostAt = 0;
				}
				dispatch(event);
			};
			ws.onclose = () => {
				if (over || socket.current !== ws) return;
				if (!held) return finish("refused");
				if (lostAt === 0) lostAt = Date.now();
				if (Date.now() - lostAt > COME_BACK_MS) return finish("dropped");
				dispatch({ type: "lost" });
				timer = setTimeout(connect, AGAIN_MS);
			};
		};
		stop.current = () => {
			over = true;
			clearTimeout(timer);
			socket.current?.close();
			socket.current = undefined;
		};
		dispatch({ type: "taking" });
		connect();
	}, [sessionId, simulate, show]);

	const send = useCallback((input: Record<string, unknown>) => {
		if (socket.current?.readyState === WebSocket.OPEN) socket.current.send(JSON.stringify(input));
	}, []);

	useEffect(
		() => () => {
			// Leaving the conversation hands the browser back, rather than keeping the agent out for the lease.
			if (socket.current?.readyState === WebSocket.OPEN) socket.current.send(JSON.stringify({ type: "release" }));
			stop.current?.();
			if (shown.current !== undefined) URL.revokeObjectURL(shown.current);
		},
		[sessionId, simulate],
	);

	return { control, picture, take, send, answered: () => dispatch({ type: "answered" }) };
}
