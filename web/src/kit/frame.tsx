import { AppWindow, Building2, Check, ChevronDown, ChevronsUpDown, LayoutGrid, LogOut, MonitorCog, PanelLeftClose, PanelLeftOpen, UserRound } from "lucide-react";
import { type ComponentType, type MouseEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { useI18n } from "./i18n.tsx";
import { useMedia } from "./layout.ts";
import { load, save } from "./storage.ts";
import { Avatar, Dialog, Logo, Menu, useFeedback } from "./ui.tsx";

/** Lucide's icons fit this, and so does an icon drawn from a module's manifest. */
export type Icon = ComponentType<{ size?: number | string; "aria-hidden"?: boolean | "true" | "false" }>;

/**
 * A place in the app switcher. Every app shows the same list, Workbench first, so a person finds the same places
 * wherever they are. It comes from data, never from an app's code: a manifest, or the auth service's list of homes.
 */
export type RailApp = {
	id: string;
	label: string;
	href: string;
	icon?: Icon;
	badge?: ReactNode;
	/** Set beside a badge with a count, so the closed switcher shows a dot for it. */
	unread?: boolean;
	unavailable?: boolean;
};

export type NavGroup = "daily" | "records" | "setup";

/**
 * One of an app's sections, as its `GET /v1/me/nav` answers: only those this person can use, in menu order. `to` is a
 * path under the app's `/t/<tenant>/`. `group` is one of three fixed words, so every app sorts the same way, and `keys`
 * name the attention counts that add up to its badge.
 */
export type NavSection = { key: string; to: string; label: string; label_zh: string; group: NavGroup; keys?: string[] };

/** The groups in menu order, with the heading each shows under. Daily work needs none. */
export const NAV_GROUPS: { id: NavGroup; label?: string }[] = [{ id: "daily" }, { id: "records", label: "Records" }, { id: "setup", label: "Setup" }];

/** Sections in their groups, in the fixed order. A group word this build doesn't know shows with records, not nowhere. */
export function groupSections<T extends { group: string }>(sections: T[]): { id: NavGroup; label?: string; sections: T[] }[] {
	const known = (group: string) => NAV_GROUPS.some(({ id }) => id === group);
	return NAV_GROUPS.map((group) => ({ ...group, sections: sections.filter((section) => section.group === group.id || (group.id === "records" && !known(section.group))) })).filter((group) => group.sections.length > 0);
}

/** A section's badge: the sum of its attention counts. */
export function sectionCount(section: { keys?: string[] }, counts: Record<string, number> | undefined): number {
	return (section.keys ?? []).reduce((sum, key) => sum + (counts?.[key] ?? 0), 0);
}

export const WORKBENCH_APP = "workbench";
/** The platform console, last in a platform admin's switcher, from the auth service's homes. */
export const CONSOLE_APP = "console";

/** The account page, told which page to come back to, so it can offer a way back here. */
export function accountHref(accountUrl: string): string {
	try {
		const target = new URL(accountUrl);
		target.searchParams.set("return_to", window.location.href);
		return target.toString();
	} catch {
		return accountUrl;
	}
}

/** A module's own icon, as a mask over the text colour. Never put in the page as markup, so it can't run anything. */
export function maskIcon(svg: string): Icon {
	const image = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
	return function ModuleIcon({ size = 16 }) {
		return <span className="module-icon" aria-hidden="true" style={{ width: size, height: size, maskImage: image, WebkitMaskImage: image }} />;
	};
}

/** The places a page that refuses someone offers instead: every other app in their switcher, Workbench first. */
export function OtherPlaces({ current, apps }: { current: string; apps: RailApp[] }) {
	const { t } = useI18n();
	return (
		<>
			{apps
				.filter((app) => app.id !== current && app.unavailable !== true)
				.map((app, index) => (
					<a key={app.id} className={index === 0 ? "button primary" : "button ghost"} href={app.href}>
						{t("Open {name}", { name: app.label })}
					</a>
				))}
		</>
	);
}

type RailProps = {
	/**
	 * The app this rail is in: its ID in `apps`, its name and its home. The frame draws the logo, linking home, and the
	 * name, which opens the switcher; an app gives no markup of its own, so every app's top looks the same. `onHome`
	 * takes a plain click on the logo, for an app that moves between its pages without loading one.
	 */
	current: { id: string; label: string; href: string; onHome?(): void };
	/** What the app puts above its sections, such as New conversation and Search. */
	top?: ReactNode;
	/** Beside the app's name: the notifications bell. */
	bell?: ReactNode;
	/** The app's own sections, as `nav-link`s. */
	sections: ReactNode;
	/** Every place in the switcher, this one included. */
	apps: RailApp[];
	/** Under the sections and growing, such as Workbench's conversations. */
	children?: ReactNode;
	account: ReactNode;
	open?: boolean;
	onCollapse(): void;
};

const placeIcon = (app: RailApp): Icon => app.icon ?? (app.id === WORKBENCH_APP ? LayoutGrid : app.id === CONSOLE_APP ? MonitorCog : AppWindow);

/**
 * The app's name, which opens a menu of every place when there's somewhere else to go, so no page is a dead end. A
 * dot on the closed name says another place has something unread.
 */
function AppSwitcher({ current, apps }: { current: RailProps["current"]; apps: RailApp[] }) {
	const { t } = useI18n();
	const name = <span className="switcher-name">{current.label}</span>;
	if (!apps.some((app) => app.id !== current.id)) {
		return (
			<span className="switcher plain" title={current.label} data-testid="rail-name">
				{name}
			</span>
		);
	}
	const waiting = apps.some((app) => app.id !== current.id && app.unavailable !== true && app.unread === true);
	return (
		<Menu
			label={`${t("Switch app")}: ${current.label}`}
			title={current.label}
			triggerClass="switcher"
			panelClass="switcher-menu"
			testId="app-switcher"
			trigger={
				<>
					{name}
					<ChevronDown size={15} aria-hidden="true" />
					{waiting && <span className="switcher-dot" role="img" aria-label={t("Another app has updates")} />}
				</>
			}
		>
			{(close) =>
				apps.map((app) => {
					const AppIcon = placeIcon(app);
					const here = app.id === current.id;
					return (
						<a key={app.id} className={app.unavailable === true ? "unavailable" : undefined} href={app.href} aria-current={here ? "page" : undefined} data-testid={`app-${app.id}`} onClick={here ? close : undefined}>
							<AppIcon size={16} aria-hidden="true" />
							<span className="switcher-label">{app.label}</span>
							{here ? <Check size={15} aria-hidden="true" /> : app.badge}
						</a>
					);
				})
			}
		</Menu>
	);
}

/** A plain click, which the app may take itself; one meant for a new tab or window stays the browser's. */
const plainClick = (event: MouseEvent) => event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

/** The left rail every t10 web app draws, so moving between apps changes the name and the page, and not the frame. */
export function Rail({ current, top, bell, sections, apps, children, account, open = false, onCollapse }: RailProps) {
	const { t } = useI18n();
	return (
		<nav className={open ? "sidebar open" : "sidebar"} aria-label={current.label}>
			<div className="brand">
				<a
					className="brand-logo"
					href={current.href}
					aria-label={t("{name} home", { name: current.label })}
					data-testid="rail-logo"
					onClick={(event) => {
						if (current.onHome === undefined || !plainClick(event)) return;
						event.preventDefault();
						current.onHome();
					}}
				>
					<Logo size={26} />
				</a>
				<AppSwitcher current={current} apps={apps} />
				{bell}
				<button type="button" className="icon-button" aria-label={t("Hide sidebar")} onClick={onCollapse}>
					<PanelLeftClose size={17} aria-hidden="true" />
				</button>
			</div>
			{top}
			<div className="nav-links">{sections}</div>
			<div className="session-scroll">{children}</div>
			<footer className="sidebar-foot">{account}</footer>
		</nav>
	);
}

type AccountMenuProps = {
	name: string;
	tenant: string;
	tenants: { id: string; name: string }[];
	onSwitch(tenant: string): void;
	/** Sign out of every t10 app in this browser. */
	signOut(): Promise<void>;
	/** The account page, where name, password, second factor and sessions live for every app. From the auth service's homes. */
	accountUrl?: string;
	/** The app's own settings, if it has any, such as a link to its settings page. Nothing else goes here. */
	children?(close: () => void): ReactNode;
};

/**
 * The same account menu in every app, in the same order: workspaces, Account, the app's own settings, and one Sign
 * out. Who a person is, and their language and theme, live on the account page, never in an app. The platform console is a
 * place, so it's in the app switcher.
 */
export function AccountMenu({ name, tenant, tenants, onSwitch, signOut, accountUrl, children }: AccountMenuProps) {
	const { t, describe } = useI18n();
	const { toast } = useFeedback();
	const [busy, setBusy] = useState(false);
	const tenantName = tenants.find((option) => option.id === tenant)?.name ?? tenant;
	return (
		<Menu
			label={t("Account")}
			triggerClass="account"
			panelClass="account-menu"
			trigger={
				<>
					<Avatar name={name} size={32} />
					<span className="account-text">
						<span className="who">{name}</span>
						<span className="quiet">{tenantName}</span>
					</span>
					<ChevronsUpDown size={15} aria-hidden="true" />
				</>
			}
		>
			{(close) => (
				<>
					{tenants.length > 1 && (
						<>
							{tenants.map((option) => (
								<button key={option.id} type="button" aria-current={option.id === tenant ? "true" : undefined} onClick={() => (option.id === tenant ? close() : onSwitch(option.id))}>
									{option.id === tenant ? <Check size={15} aria-hidden="true" /> : <Building2 size={15} aria-hidden="true" />}
									{option.name}
								</button>
							))}
							<hr />
						</>
					)}
					{accountUrl !== undefined && (
						<a href={accountHref(accountUrl)} onClick={close}>
							<UserRound size={15} aria-hidden="true" />
							{t("Account")}
						</a>
					)}
					{children?.(close)}
					<button
						type="button"
						disabled={busy}
						onClick={async () => {
							setBusy(true);
							try {
								await signOut();
							} catch (error) {
								toast(describe(error instanceof Error ? error : new Error(String(error))));
								setBusy(false);
							}
						}}
					>
						<LogOut size={15} aria-hidden="true" />
						{t(busy ? "Signing out…" : "Sign out")}
					</button>
				</>
			)}
		</Menu>
	);
}

type FrameProps = {
	/** The rail, given how to close the phone drawer and how to hide the rail. */
	rail(controls: { open: boolean; close(): void; collapse(): void }): ReactNode;
	/** Any change here closes the phone drawer, such as the page's path. */
	place: string;
	/** On a phone, the bar across the top says which app this is and holds its bell. */
	title?: ReactNode;
	bell?: ReactNode;
	children: ReactNode;
};

/**
 * The rail and the page, the same in every app: a hideable rail on a wide screen, and on a phone a drawer opened from
 * a one-line bar that names the app and holds its bell.
 */
export function Frame({ rail, place, title, bell, children }: FrameProps) {
	const { t } = useI18n();
	const mobile = useMedia("(max-width: 600px)");
	const [drawer, setDrawer] = useState(false);
	const [collapsed, setCollapsed] = useState(load("sidebar") === "hidden");
	const menuButton = useRef<HTMLButtonElement>(null);
	useEffect(() => setDrawer(false), [place, mobile]);
	const hide = (hidden: boolean) => {
		setCollapsed(hidden);
		save("sidebar", hidden ? "hidden" : undefined);
	};
	const close = () => setDrawer(false);
	const toggle = (
		<button
			type="button"
			ref={menuButton}
			className="drawer-toggle icon-button"
			aria-label={t("Menu")}
			aria-expanded={drawer}
			onClick={() => {
				hide(false);
				setDrawer(!drawer);
			}}
		>
			<PanelLeftOpen size={18} aria-hidden="true" />
		</button>
	);
	return (
		<div className={collapsed ? "shell collapsed" : "shell"}>
			{mobile ? (
				<header className="phone-bar" data-testid="phone-bar">
					{toggle}
					<span className="phone-title">{title}</span>
					{bell}
				</header>
			) : (
				toggle
			)}
			{mobile
				? drawer && (
						<Dialog label={t("Menu")} onClose={close} className="sidebar-dialog" backdropClassName="sidebar-backdrop">
							{rail({ open: true, close, collapse: close })}
						</Dialog>
					)
				: rail({ open: false, close, collapse: () => hide(true) })}
			<main className="content">{children}</main>
		</div>
	);
}

/** Puts focus back on the drawer button, for a dialog opened from the drawer that has closed it. */
export function focusMenuButton(): void {
	requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(".drawer-toggle")?.focus());
}
