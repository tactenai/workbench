import type { QueryClient } from "@tanstack/react-query";
import type { LucideIcon } from "lucide-react";
import type { ComponentType, ReactElement } from "react";
import type { SessionInfo } from "../lib/agent.ts";

/** A menu icon: one of lucide's, or one a module drew in its manifest. */
export type { Icon } from "../kit/frame.tsx";
import type { Icon } from "../kit/frame.tsx";

/** A page under `/t/:tenant/`. */
export type ModuleRoute = { path: string; element: ReactElement };

export type ModuleNav = {
	key: string;
	/** English, like every string here. The shell translates it. */
	label: string;
	to: string;
	/** Set for a module with its own app: the entry leaves the workbench, and `to` isn't used. */
	href?: string;
	icon: Icon;
	/** For a module with its own app: its sections for this person, shown under its entry when they open them. */
	Sections?: ComponentType;
	/** For a module with its own app: it lists this person's conversations there, shown with Workbench's own. */
	conversations?: boolean;
	/** Show the module's unread count beside this entry. */
	unread?: boolean;
	/** For tenant admins. The page still checks for itself. */
	adminOnly?: boolean;
	/** For tenant admins and this module's admins, who hold its `<prefix>:admin` business permission. The page still checks for itself. */
	moduleAdmin?: boolean;
};

/** Something a person can do with an agent's reply, such as sending it to a teammate. */
export type ResultAction = {
	label: string;
	icon: LucideIcon;
	Dialog: ComponentType<{ text: string; onClose(): void }>;
};

/** Administration's own tabs that a module's settings can join. Activity is the auth service's log, so nothing joins it. */
export type AdminTab = "people" | "organization" | "roles" | "agents" | "security";

/**
 * A module's settings in Administration, for tenant admins. `Settings` renders whole cards. A module with one or two
 * switches joins the built-in tab they belong with; one with more takes a tab of its own, beside the built-in tab named
 * in `after`, or with the tenant's data before Activity. A module page that's already in the menu, such as a library,
 * stays there and gets no tab: Administration holds settings, not a second copy of a page.
 */
export type ModuleAdmin = {
	Settings: ComponentType;
	/**
	 * Whether this person may open the tab although they aren't a tenant admin, as the module answers, such as for its
	 * curators. Administration then shows them this tab alone. Only a hint: the module still refuses.
	 */
	allowed?(): Promise<boolean>;
} & ({ joins: AdminTab } | { label: string; icon: LucideIcon; id?: string; after?: AdminTab });

/**
 * What a module adds to another module's record page, as a tab or a section, such as memory on a work group's page.
 * `on` is the record's type, `<module>:<type>` (`collab:work_group`), or `auth:account` for an agent teammate's page.
 * The host page passes what it knows of the viewer; the panel still asks its module, which still checks.
 */
export type RecordPanel = { on: string; key: string; label: string; icon: LucideIcon; Panel: ComponentType<RecordPanelProps> };

export type RecordPanelProps = {
	/** The record's ID, such as `wg_1` or `acc_builder`. */
	id: string;
	/** Its name, where the page has one. */
	name?: string;
	/** The viewer is on the record, such as a work group's member. */
	member: boolean;
	/** The viewer owns or answers for the record, such as a work group's owner. */
	owner: boolean;
};

/** An upload's answer: where the file is in the conversation's workspace, and the start of a document's text. */
export type Uploaded = { id: string; name: string; path: string; size: number; mimeType: string; staged: boolean; excerpt?: string };

/** Puts a person's files into their own conversation's workspace. */
export type Uploads = {
	/** Sends one file, reporting progress from 0 to 1. A refusal throws an `ApiError`, such as `413` naming a limit. */
	upload(session: SessionInfo, file: File, onProgress?: (fraction: number) => void, signal?: AbortSignal): Promise<Uploaded>;
	/** Deletes an upload not sent after all. */
	remove(session: SessionInfo, id: string): Promise<void>;
	/** Where a sent file downloads from, when the conversation's files can be read. */
	href?(session: SessionInfo, path: string): string | undefined;
};

/** A draft or a Done-for-you entry of this module, for a line the module adds to its card, such as where it goes. */
export type DraftNoteProps = { action: string; params?: Record<string, unknown>; object?: string; done: boolean };

/** Something a new tenant needs from its admin, shown on Home until it's done. `check` asks the module, so it can't drift from what's true. */
export type SetupStep = {
	key: string;
	label: string;
	to: string;
	check(tenant: string): Promise<boolean>;
};

/**
 * Everything the shell knows about a business module. Only this object and the module's own folder know its routes,
 * so a new module adds a folder and one line in `index.tsx`.
 */
/** One record search found: its name, and its page in the module. */
export type SearchHit = { key: string; label: string; to: string; hint?: string };

/**
 * The place beside a conversation, which Results shares: one of them shows at a time. A tool draws into `element` (a
 * portal) and says through `onOpen` whether it does; `asked` goes up when the person asks for Results instead.
 */
export type SidePlace = { element: HTMLElement | null; asked: number; onOpen(open: boolean): void };

export type WorkbenchModule = {
	/** The ID in its manifest, and in `MODULE_URLS`. */
	id: string;
	/** Its name, in English, for a module with no menu entry to take it from. */
	label?: string;
	/** The manifest's major version this code was written for. Any other hides the module. */
	apiVersion: number;
	/** "role" hides it from anyone holding no business role in it. Leave it out where every member has some use for it. Only a hint: the module still refuses. */
	access?: "role";
	routes: ModuleRoute[];
	nav: ModuleNav[];
	/** What a notification's event kind means to a reader, with its detail where the module says more from it. */
	eventLabel(kind: string, detail?: Record<string, unknown>): string;
	/**
	 * Pages for this module's records, by type, with `:id` where the ID goes, such as `{ work_item: "tasks/:id" }`. A
	 * notification from any module whose target names one of these records opens it.
	 */
	records?: Record<string, string>;
	/** The name of one of this module's `records`, such as a task's title, from a notification's `<module>:<type>:<id>` target. */
	RecordName?: ComponentType<{ type: string; id: string }>;
	/** Called when new notifications arrive, to refresh what they change. */
	onNotifications?(client: QueryClient): void;
	/**
	 * A person's name, for an `auth:user:<id>` reference in a draft or record, from a module that has a directory of
	 * people. The shell uses the first module that has one.
	 */
	PersonName?: ComponentType<{ id: string }>;
	/** Rows for Home's "Needs you" list. */
	HomeRows?: ComponentType;
	/** Rows for what this person is waiting on, after every module's `HomeRows`. */
	WaitingRows?: ComponentType;
	admin?: ModuleAdmin | ModuleAdmin[];
	setup?: SetupStep[];
	resultAction?: ResultAction;
	/** Records whose names match what's typed in search, as pages in this module, best first. Search waits for two characters. */
	search?(query: string): Promise<SearchHit[]>;
	/** A chip in a conversation's header, when the conversation came from this module. */
	SessionChip?: ComponentType<{ session: SessionInfo }>;
	/** A card on Settings, for this person's own use of the module. */
	PersonalSettings?: ComponentType;
	/** Tabs or sections this module adds to other modules' record pages. */
	recordPanels?: RecordPanel[];
	/** A line on its drafts' and Done-for-you cards, such as where a draft goes and what happens on confirming. */
	DraftNote?: ComponentType<DraftNoteProps>;
	/**
	 * Controls in a conversation's header, such as a switch kept in the session's metadata, and what they show.
	 * `finishedTools` counts the tool calls finished in the conversation so far, so a tool can read again after one;
	 * `tools` are the conversation's tool calls, running ones included, by name; `busy` is whether a turn runs; `send`
	 * sends a message as the person, as the composer does, for something they did in the tool. `side` is the place beside
	 * the conversation, for what a tool shows at length.
	 */
	SessionTools?: ComponentType<{ session: SessionInfo; agent: string; finishedTools?: number; tools?: SessionTool[]; busy?: boolean; send?(text: string): void; side?: SidePlace }>;
	/**
	 * What a test chat of a draft shows beside its log: its session, its finished tool calls, and whether a turn runs
	 * (a test chat doesn't see tool calls as they start); `send` as for `SessionTools`.
	 */
	TestChatTools?: ComponentType<{ sessionId: string; tools: SessionTool[]; busy: boolean; send?(text: string): void }>;
	/**
	 * Where the files a person attaches in a conversation go, on a session that reports `files` (contracts/agent): the
	 * module holding conversations' workspaces. The shell uses the first module that has one.
	 */
	uploads?: Uploads;
	/**
	 * The page for a conversation whose replica is gone (`detached`, the workspace's `contracts/sessions/`), from a
	 * module that keeps such conversations. The shell uses the first module that has one.
	 */
	DetachedSession?: ComponentType<{ agent: string; sessionId: string }>;
};

/** A tool call in a conversation, as a module's session tools are given them. */
export type SessionTool = { callId: string; name: string; state: "running" | "done" | "failed" };
