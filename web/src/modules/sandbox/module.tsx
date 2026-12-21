import type { SessionInfo } from "../../lib/agent.ts";
import type { SessionTool, SidePlace, WorkbenchModule } from "../types.ts";
import { fileHref, removeUpload, simulated, upload } from "./api.ts";
import { SessionBrowser, TestChatBrowser } from "./Browser.tsx";
import { SessionFiles } from "./Files.tsx";

/** The conversation header's 浏览器 (Browser), then 文件 (Files). */
function SessionTools(props: { session: SessionInfo; agent: string; finishedTools?: number; tools?: SessionTool[]; busy?: boolean; send?(text: string): void; side?: SidePlace }) {
	return (
		<>
			<SessionBrowser {...props} />
			<SessionFiles {...props} />
		</>
	);
}

/**
 * Workspaces, from `t10-sandbox`: a conversation's 文件 (Files) in its header, once it has a workspace, its 浏览器
 * (Browser) live once the agent browses, which the person may take control of, in a test chat too, and where files a person attaches in a conversation go.
 * It has no menu entry and no settings here: whether an agent may reach the internet from its workspace is part of the
 * agent's customization, in the agents module.
 */
export const sandbox: WorkbenchModule = {
	id: "sandbox",
	label: "Files",
	apiVersion: 1,
	routes: [],
	nav: [],
	eventLabel: (kind) => kind,
	SessionTools,
	TestChatTools: TestChatBrowser,
	uploads: {
		upload: (session, file, onProgress, signal) => upload(session.sessionId, file, simulated(session.metadata), onProgress, signal),
		remove: (session, id) => removeUpload(session.sessionId, id, simulated(session.metadata)),
		// A test chat's workspace is never served.
		href: (session, path) => (simulated(session.metadata) ? undefined : fileHref(session.sessionId, path)),
	},
};
