import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useAccount } from "wagmi";
import FeedbackModal from "./FeedbackModal";
import { useEducationalIdentityArgs } from "../hooks/useEducationalIdentityArgs.js";
import { warnIfIdentityNotInitialized } from "../utils/identityReadiness.js";
import {
    buildLabsStatusUrl,
    getWeb3eduBackendUrl,
} from "../lib/web3eduBackend.js";
import { getEducationalIdentityInput, getLabsStatusReadIdentity, postLabsStart, postLabsComplete } from "../utils/labWriteApi.js";
import { mapCoding01CompletionError } from "../utils/coding01Eligibility.js";
import { mapCoding02EvidenceError } from "../utils/coding02Evidence.js";

const COPY = {
    en: {
        claimButton: "✅ Claim completion",
        completionDescription:
            "After completing the lab, record your completion to update your progress in Web3Edu.",
        claimingButton: "Recording…",
        successMessage: "✔ Completion recorded successfully",
        checkingStatus: "Checking completion status…",
        completedOn: "Completed on:",
        accountNotReadyError: "Your Web3Edu Account is not ready yet. Finish sign-in or wait a moment, then try again.",
        provisioningStatus: "Setting up your Web3Edu Account…",
        signInRequiredError: "Sign in to your Web3Edu account to claim completion",
        labIdMissingError: "Lab ID missing",
        backendError: "Failed to record completion",
        backToOverview: "⬅ Back to lab overview",
    },
    gr: {
        claimButton: "✅ Δήλωση Ολοκλήρωσης",
        completionDescription:
            "Αφού ολοκληρώσετε το εργαστήριο, καταγράψτε την ολοκλήρωσή του για να ενημερωθεί η πρόοδός σας στο Web3Edu.",
        claimingButton: "Καταγραφή…",
        successMessage: "✔ Η ολοκλήρωση καταγράφηκε επιτυχώς",
        checkingStatus: "Έλεγχος κατάστασης ολοκλήρωσης…",
        completedOn: "Ολοκληρώθηκε στις:",
        accountNotReadyError: "Ο Web3Edu Account σου δεν είναι ακόμα έτοιμος. Ολοκλήρωσε την είσοδο ή περίμενε λίγο και δοκίμασε ξανά.",
        provisioningStatus: "Ρύθμιση Web3Edu Account…",
        signInRequiredError: "Συνδεθείτε στον λογαριασμό Web3Edu για να δηλώσετε ολοκλήρωση",
        labIdMissingError: "Λείπει το Lab ID",
        backendError: "Αποτυχία καταγραφής ολοκλήρωσης",
        backToOverview: "⬅ Επιστροφή στην επισκόπηση",
    },
};

function normalizeBackLinkPath(backHref) {
    if (!backHref) return null;
    if (backHref.startsWith("/#/")) return backHref.slice(2);
    if (backHref.startsWith("#/")) return backHref.slice(1);
    return backHref;
}

export default function LabCompletionClaim({
    labId,
    language = "en",
    backHref = null,
    backLabel = null,
    labTitle = null,
    claimButtonLabel = null,
    claimingButtonLabel = null,
    /**
     * When true (Coding01 authoritative labCompleted), render as already
     * completed without exposing a claim button or awarding XP/celebration —
     * even if the secondary /labs/status request fails.
     */
    initiallyCompleted = false,
}) {
    const labels = COPY[language] || COPY.en;
    const BACKEND = getWeb3eduBackendUrl();

    const { address } = useAccount();
    const identityArgs = useEducationalIdentityArgs();
    const smartAccount = identityArgs.smartAccount;
    const identityOwner = identityArgs.owner;

    // identityInput → educational `wallet` (backend canonicalizes).
    const {
        identityInput: effectiveWallet,
        owner: ownerForWrites,
    } = useMemo(() => getEducationalIdentityInput(identityArgs), [identityArgs]);
    const { identityAddress } = useMemo(
        () => getLabsStatusReadIdentity(identityArgs),
        [identityArgs]
    );
    const isProvisioningIdentity = Boolean(
        identityArgs.idToken &&
            !effectiveWallet &&
            (identityArgs.socialIdentityLoading === true ||
                identityArgs.oidcAuthLoading === true)
    );

    const [claiming, setClaiming] = useState(false);
    const [claimed, setClaimed] = useState(Boolean(initiallyCompleted));
    const [error, setError] = useState(null);
    const [checkingStatus, setCheckingStatus] = useState(!initiallyCompleted);
    const [completedAt, setCompletedAt] = useState(null);
    const [showCelebration, setShowCelebration] = useState(false);
    const [showFeedback, setShowFeedback] = useState(false);

    useEffect(() => {
        if (initiallyCompleted) {
            setClaimed(true);
            setCheckingStatus(false);
            setShowCelebration(false);
        }
    }, [initiallyCompleted]);

    useEffect(() => {
        if (!labId) {
            setCheckingStatus(false);
            return;
        }
        if (initiallyCompleted) {
            // Authoritative completed presentation already applied; optional
            // secondary status may enrich completedAt but must never reopen claim.
            if (!identityAddress) {
                setCheckingStatus(false);
                return;
            }
            const enrichCompletedAt = async () => {
                try {
                    const res = await fetch(
                        buildLabsStatusUrl(identityAddress, labId, null)
                    );
                    if (!res.ok) return;
                    const data = await res.json();
                    if (data.completed === true && data.completedAt) {
                        setCompletedAt(data.completedAt);
                    }
                } catch {
                    /* non-fatal — keep initiallyCompleted claimed presentation */
                } finally {
                    setClaimed(true);
                    setCheckingStatus(false);
                }
            };
            void enrichCompletedAt();
            return;
        }
        if (!identityAddress) {
            warnIfIdentityNotInitialized("LabCompletionClaim:readStatus", {
                smartAccount,
                owner: identityOwner,
            });
            setCheckingStatus(false);
            return;
        }

        const checkCompletion = async () => {
            try {
                if (import.meta.env.DEV) {
                    // eslint-disable-next-line no-console -- AA / backend integration debug
                    console.log("API CALL", { identityAddress, statusOwner: null });
                }
                const res = await fetch(
                    buildLabsStatusUrl(identityAddress, labId, null)
                );
                if (!res.ok) return;

                const data = await res.json();
                if (data.completed === true) {
                    setClaimed(true);
                    setCompletedAt(data.completedAt || null);
                }
            } catch (err) {
                // eslint-disable-next-line no-console -- non-fatal status restore
                console.warn("Failed to restore lab completion state", err);
            } finally {
                setCheckingStatus(false);
            }
        };

        checkCompletion();
    }, [identityAddress, labId, smartAccount, identityOwner, initiallyCompleted]);

    useEffect(() => {
        if (!showCelebration) return undefined;

        const durationMs = 1800;
        const pieceCount = 120;
        const start = Date.now();
        const colors = ["#22c55e", "#38bdf8", "#a78bfa", "#f59e0b", "#f43f5e"];
        const particles = Array.from({ length: pieceCount }, () => ({
            x: Math.random() * window.innerWidth,
            y: -20 - Math.random() * window.innerHeight * 0.4,
            r: 2 + Math.random() * 5,
            vy: 2 + Math.random() * 3,
            vx: -1.25 + Math.random() * 2.5,
            tilt: Math.random() * Math.PI * 2,
            spin: -0.1 + Math.random() * 0.2,
            color: colors[Math.floor(Math.random() * colors.length)],
        }));

        const canvas = document.createElement("canvas");
        canvas.width = window.innerWidth;
        canvas.height = window.innerHeight;
        canvas.style.position = "fixed";
        canvas.style.inset = "0";
        canvas.style.pointerEvents = "none";
        canvas.style.zIndex = "90";
        document.body.appendChild(canvas);

        const ctx = canvas.getContext("2d");
        if (!ctx) {
            canvas.remove();
            setShowCelebration(false);
            return undefined;
        }

        const onResize = () => {
            canvas.width = window.innerWidth;
            canvas.height = window.innerHeight;
        };
        window.addEventListener("resize", onResize);

        let rafId = 0;
        const animate = () => {
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            particles.forEach((p) => {
                p.x += p.vx + Math.sin(p.tilt) * 0.5;
                p.y += p.vy;
                p.tilt += p.spin;

                ctx.fillStyle = p.color;
                ctx.beginPath();
                ctx.ellipse(p.x, p.y, p.r, p.r * 0.65, p.tilt, 0, Math.PI * 2);
                ctx.fill();
            });

            if (Date.now() - start < durationMs) {
                rafId = requestAnimationFrame(animate);
            } else {
                setShowCelebration(false);
            }
        };

        rafId = requestAnimationFrame(animate);

        return () => {
            cancelAnimationFrame(rafId);
            window.removeEventListener("resize", onResize);
            canvas.remove();
        };
    }, [showCelebration]);

    useEffect(() => {
        if (checkingStatus || !claimed || !labId) return;
        if (!address && !ownerForWrites) return;

        const submitted = localStorage.getItem(`feedback_${labId}`) === "true";
        const prompted = localStorage.getItem(`feedback_prompted_${labId}`) === "true";
        if (submitted || prompted) return;

        setShowFeedback(true);
    }, [checkingStatus, claimed, labId, address, ownerForWrites]);

    const handleClaimCompletion = async () => {
        if (claimed || initiallyCompleted) return;

        const idToken = identityArgs.idToken;
        if (!idToken || typeof idToken !== "string" || !idToken.trim()) {
            setError(labels.signInRequiredError);
            return;
        }

        if (!effectiveWallet) {
            warnIfIdentityNotInitialized("LabCompletionClaim", {
                smartAccount: effectiveWallet,
                owner: identityOwner,
            });
            setError(labels.accountNotReadyError);
            return;
        }

        if (!labId) {
            setError(labels.labIdMissingError);
            return;
        }

        setClaiming(true);
        setError(null);

        try {
            const startRes = await postLabsStart({
                apiBase: BACKEND,
                labId,
                ...identityArgs,
                idToken,
            });
            if (!startRes.ok && startRes.status !== 204) {
                throw new Error("Could not register lab start");
            }

            const { ok, status, data: completePayload } = await postLabsComplete({
                apiBase: BACKEND,
                idToken,
                labId,
                wallet: effectiveWallet,
                owner: ownerForWrites,
            });

            if (completePayload?.identityKey != null) {
                // eslint-disable-next-line no-console -- backend integration diagnostic
                console.log("LAB IDENTITY KEY", completePayload.identityKey);
            }

            if (!ok) {
                console.error("LAB COMPLETE ERROR RESPONSE", completePayload, status);
                const code = completePayload?.error;
                if (labId === "coding02" && code) {
                    throw new Error(mapCoding02EvidenceError(code, language));
                }
                if (labId === "coding01" && code) {
                    throw new Error(mapCoding01CompletionError(code, language));
                }
                throw new Error(code || "Backend rejected completion");
            }

            setClaimed(true);
            setCompletedAt(new Date().toISOString());
            setShowCelebration(true);
            setShowFeedback(true);
            try {
                if (typeof window !== "undefined") {
                    window.dispatchEvent(new Event("web3edu-progress-updated"));
                }
            } catch {
                /* ignore */
            }
        } catch (err) {
            console.error(err);
            setError(err?.message || labels.backendError);
        } finally {
            setClaiming(false);
        }
    };

    return (
        <div className="mt-4">
            {checkingStatus && (
                <p className="text-sm text-slate-500 dark:text-slate-400">{labels.checkingStatus}</p>
            )}

            {!claimed && !checkingStatus && (
                <>
                    <p className="mb-3 text-sm text-slate-600 dark:text-slate-300">
                        {labels.completionDescription}
                    </p>
                    {isProvisioningIdentity ? (
                        <p className="text-sm text-slate-500 dark:text-slate-400">
                            {labels.provisioningStatus}
                        </p>
                    ) : null}
                    <button
                        onClick={handleClaimCompletion}
                        disabled={claiming || isProvisioningIdentity}
                        className={`px-5 py-2 rounded-md font-semibold text-white transition ${claiming || isProvisioningIdentity
                            ? "bg-slate-400 cursor-not-allowed"
                            : "bg-green-600 hover:bg-green-700"
                            }`}
                    >
                        {claiming
                            ? (claimingButtonLabel || labels.claimingButton)
                            : (claimButtonLabel || labels.claimButton)}
                    </button>
                </>
            )}

            {claimed && (
                <div className="rounded-xl border border-green-300/60 dark:border-green-700/40 bg-green-50 dark:bg-green-900/20 p-4">
                    <p className="font-semibold text-green-700 dark:text-green-400">{labels.successMessage}</p>
                    {completedAt && (
                        <p className="text-xs mt-1 text-green-600 dark:text-green-400">
                            {labels.completedOn} {new Date(completedAt).toLocaleString()}
                        </p>
                    )}
                </div>
            )}

            {error && (
                <p className="mt-3 text-sm text-red-600 dark:text-red-400">{error}</p>
            )}

            {backHref && (
                <Link
                    to={normalizeBackLinkPath(backHref)}
                    className="inline-block mt-4 px-4 py-2 rounded-md bg-slate-700 text-white hover:bg-slate-800"
                >
                    {backLabel || labels.backToOverview}
                </Link>
            )}

            <FeedbackModal
                isOpen={showFeedback}
                onClose={() => {
                    if (labId) {
                        localStorage.setItem(`feedback_prompted_${labId}`, "true");
                    }
                    setShowFeedback(false);
                }}
                labId={labId}
                labTitle={labTitle}
                language={language}
                submitterAddressOverride={address ?? ownerForWrites}
                onSubmit={async (feedback) => {
                    const res = await fetch(`${BACKEND}/feedback`, {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify(feedback),
                    });
                    if (!res.ok) {
                        throw new Error(`Feedback request failed with status ${res.status}`);
                    }
                }}
            />
        </div>
    );
}
