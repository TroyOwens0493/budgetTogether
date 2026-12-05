import { useMutation, useQuery } from "convex/react";
import {
	ArrowLeftRight,
	BookOpen,
	CalendarDays,
	Landmark,
	LayoutDashboard,
	LogOut,
	Menu,
	PiggyBank,
	TrendingUp,
	UserRound,
	X,
} from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { authClient } from "../lib/auth-client";
import { errorMessage } from "../lib/error-message";
import { AccountsView } from "./AccountsView";
import { BudgetReadBoundary } from "./BudgetReadBoundary";
import { ActionErrorContext, ErrorBanner } from "./ErrorBanner";
import { FundsView } from "./FundsView";
import { InviteReview } from "./InviteReview";
import { NoticeContext } from "./Notice";
import { OverviewView } from "./OverviewView";
import { PlanView } from "./PlanView";
import { ProfileView } from "./ProfileView";
import { ProjectionsView } from "./ProjectionsView";
import { TransactionsView } from "./TransactionsView";
import { useAlerts } from "./useAlerts";
import type { Home, Run } from "./view-types";

const nav = [
	["overview", "Overview", LayoutDashboard],
	["transactions", "Transactions", ArrowLeftRight],
	["budget", "Monthly budget", CalendarDays],
	["funds", "Funds", PiggyBank],
	["projections", "Projections", TrendingUp],
	["accounts", "Accounts & sharing", Landmark],
] as const;
export function BudgetApp({ home }: { home: Home }) {
	const membershipKey = home.spaces
		.map((space) => `${space._id}:${space.active}`)
		.join(",");
	return (
		<BudgetReadBoundary membershipKey={membershipKey}>
			<BudgetAppContent home={home} />
		</BudgetReadBoundary>
	);
}

function BudgetAppContent({ home }: { home: Home }) {
	const [menuOpen, setMenuOpen] = useState(false);
	const menuId = useId();
	const menuButton = useRef<HTMLButtonElement>(null);
	const closeMenu = () => {
		setMenuOpen(false);
		menuButton.current?.focus();
	};
	useEffect(() => {
		if (!menuOpen) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				setMenuOpen(false);
				menuButton.current?.focus();
			}
		};
		document.addEventListener("keydown", onKeyDown);
		return () => document.removeEventListener("keydown", onKeyDown);
	}, [menuOpen]);
	const [selected, setSelected] = useState(
		home.spaces.find((x) => x.active && x.type === "shared")?._id ??
			home.spaces.find((x) => x.active)?._id ??
			home.spaces[0]._id,
	);
	const [inviteToken, setInviteToken] = useState(() =>
		typeof window === "undefined"
			? null
			: new URLSearchParams(window.location.search).get("invite"),
	);
	const [acceptedSpace, setAcceptedSpace] = useState<Id<"spaces"> | null>(null);
	useEffect(() => {
		if (
			acceptedSpace &&
			home.spaces.some((space) => space._id === acceptedSpace)
		) {
			setSelected(acceptedSpace);
			setAcceptedSpace(null);
		}
	}, [acceptedSpace, home.spaces]);
	const space = home.spaces.find((x) => x._id === selected) ?? home.spaces[0];
	const personalSpace = home.spaces.find(
		(s) => s.active && s.type === "private",
	);
	const sharedSpace = home.spaces.find((s) => s.active && s.type === "shared");
	useEffect(() => {
		if (selected !== space._id) setSelected(space._id);
	}, [selected, space._id]);
	const currentMonth = new Intl.DateTimeFormat("en-CA", {
		timeZone: space.timeZone,
		year: "numeric",
		month: "2-digit",
	}).formatToParts(new Date());
	const [month, setMonth] = useState(
		`${currentMonth.find((x) => x.type === "year")!.value}-${currentMonth.find((x) => x.type === "month")!.value}`,
	);
	const [view, setView] = useState<string>("overview");
	const pageName = nav.find(([id]) => id === view)?.[1] ?? "Profile";
	const noticeContext = `${space._id}:${month}:${view}`;
	const [notice, updateNotice] = useState({ text: "", context: noticeContext });
	const setNotice = useCallback(
		(text: string) => updateNotice({ text, context: noticeContext }),
		[noticeContext],
	);
	useEffect(() => {
		updateNotice({ text: "", context: noticeContext });
	}, [noticeContext]);
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	const data = useQuery(api.budgets.dashboard, { spaceId: space._id, month });
	const run: Run = async (work, success = "Saved.") => {
		setBusy(true);
		setError("");
		setNotice("");
		try {
			await work();
			// An empty message keeps a notice that the work posted itself.
			if (success) setNotice(success);
			return true;
		} catch (e) {
			setError(
				errorMessage(
					e,
					"That didn't go through. Check your connection and try again.",
				),
			);
			return false;
		} finally {
			setBusy(false);
		}
	};
	const ensureMonth = useMutation(api.budgets.ensureMonth);
	useEffect(() => {
		if (space.active)
			void ensureMonth({ spaceId: space._id, month }).catch((e) =>
				setError(
					errorMessage(
						e,
						"We couldn't open this month. Check your connection and reload the page.",
					),
				),
			);
	}, [space._id, space.active, month, ensureMonth]);
	const props = { spaceId: space._id, month, active: space.active, run };
	const alerts = useAlerts(props);
	if (inviteToken)
		return (
			<InviteReview
				token={inviteToken}
				email={home.user.email}
				onClose={() => setInviteToken(null)}
				onAccepted={(spaceId) => {
					setAcceptedSpace(spaceId);
					setInviteToken(null);
					setNotice(
						"Shared budget created. Choose which accounts to move in Accounts & sharing.",
					);
				}}
			/>
		);

	return (
		<ActionErrorContext.Provider
			value={{ message: error, dismiss: () => setError("") }}
		>
			<div className="app-shell">
				<aside className="sidebar">
					<div className="sidebar-header">
						<a className="brand" href="/">
							<span>b.</span> budget together
						</a>
					</div>
					<div
						id={menuId}
						className={`sidebar-menu${menuOpen ? " is-open" : ""}`}
					>
						{personalSpace && sharedSpace && (
							<fieldset className="space-toggle" aria-label="Budget space">
								{(
									[
										[personalSpace, "Personal"],
										[sharedSpace, "Shared"],
									] as const
								).map(([budget, title]) => (
									<button
										key={budget._id}
										type="button"
										aria-pressed={space._id === budget._id}
										onClick={() => {
											setSelected(budget._id);
											closeMenu();
										}}
									>
										{title}
									</button>
								))}
							</fieldset>
						)}
						<nav aria-label="Main navigation">
							{nav.map(([id, name, Icon]) => (
								<button
									key={id}
									type="button"
									className={view === id ? "nav-item selected" : "nav-item"}
									aria-current={view === id ? "page" : undefined}
									onClick={() => {
										setView(id);
										closeMenu();
									}}
								>
									<Icon size={18} />
									{name}
								</button>
							))}
						</nav>
						<div className="sidebar-bottom">
							<button
								className="nav-item"
								type="button"
								onClick={() => {
									setView("profile");
									closeMenu();
								}}
							>
								<UserRound size={18} />
								Profile
							</button>
							<a className="nav-item" href="/learn">
								<BookOpen size={18} aria-hidden="true" />
								Learn
							</a>
							<button
								className="nav-item"
								type="button"
								onClick={() =>
									run(async () => {
										await authClient.signOut();
										window.location.reload();
									}, "Signed out.")
								}
							>
								<LogOut size={18} />
								Sign out
							</button>
						</div>
					</div>
				</aside>
				<main className="main-content">
					<header className="topbar">
						<button
							type="button"
							className="mobile-menu-toggle"
							ref={menuButton}
							aria-label={menuOpen ? "Close navigation" : "Open navigation"}
							aria-expanded={menuOpen}
							aria-controls={menuId}
							onClick={() => setMenuOpen((open) => !open)}
						>
							{menuOpen ? <X size={24} /> : <Menu size={24} />}
						</button>
						<span className="page-name">
							{space.type === "shared" ? "Our household" : "Personal"}{" "}
							<span className="slash">/</span> <strong>{pageName}</strong>
						</span>
						<div>
							{alerts.button}
							{view !== "projections" && view !== "profile" && (
								<label className="month-picker">
									<span className="sr-only">Reporting month</span>
									<input
										type="month"
										min="0001-01"
										max="9999-12"
										value={month}
										onChange={(e) => {
											if (/^\d{4}-(0[1-9]|1[0-2])$/.test(e.target.value))
												setMonth(e.target.value);
										}}
									/>
								</label>
							)}
							<span className="avatar">
								{home.profile?.name.slice(0, 2).toUpperCase()}
							</span>
						</div>
					</header>
					{error && (
						<ErrorBanner message={error} onDismiss={() => setError("")} />
					)}
					{notice.text && notice.context === noticeContext && (
						<div className="save-notice" aria-live="polite">
							{notice.text}
						</div>
					)}
					<NoticeContext.Provider value={setNotice}>
						<div aria-busy={busy} onChangeCapture={() => setNotice("")}>
							{view === "projections" ? (
								<ProjectionsView
									key={space._id}
									spaceId={space._id}
									active={space.active}
									run={run}
									onOpenPlan={(month) => {
										setMonth(month);
										setView("budget");
									}}
									onOpenAccounts={() => setView("accounts")}
								/>
							) : !data ? (
								<p aria-live="polite">Loading this month…</p>
							) : view === "overview" ? (
								<OverviewView
									key={space._id}
									run={run}
									spaceId={space._id}
									month={month}
									active={space.active}
									data={data}
									onOpenPlan={() => setView("budget")}
									onOpenTransactions={() => setView("transactions")}
								/>
							) : view === "transactions" ? (
								<TransactionsView
									key={space._id}
									{...props}
									categories={data.categories}
									onOpenAccounts={() => setView("accounts")}
								/>
							) : view === "budget" ? (
								<>
									{alerts.budgetNotices}
									<PlanView
										key={`${space._id}:${month}`}
										{...props}
										data={data}
										shared={space.type === "shared"}
									/>
								</>
							) : view === "funds" ? (
								<FundsView
									key={`${space._id}:${month}`}
									{...props}
									data={data.fundPlan}
								/>
							) : view === "profile" ? (
								<ProfileView
									profile={home.profile!}
									email={home.user.email}
									run={run}
								/>
							) : (
								<AccountsView
									key={space._id}
									{...props}
									home={home}
									fundedByShared={Boolean(data.fundedBy)}
								/>
							)}
						</div>
					</NoticeContext.Provider>
				</main>
				{alerts.dialog}
			</div>
		</ActionErrorContext.Provider>
	);
}
