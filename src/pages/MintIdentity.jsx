import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAccount, useConfig } from "wagmi";
import { getAccount } from "wagmi/actions";
import { ethers } from "ethers";
import PageShell from "../components/PageShell.jsx";
import identityIcon from "../assets/icons/identity-icon.webp";
import {
  buildUserOp,
  submitUserOp,
  getUserOpReceipt,
  resolveIdentity,
} from "../api/aa.js";
import { pickSmartAccountFromPayload } from "../utils/aaResolvePayload.js";
import { getOwnerWallet, readConnectedEoaAddress } from "../utils/aaIdentity.js";
import { useIdentity } from "../context/useIdentity.js";
import { useSocialIdentity } from "../context/SocialIdentityContext.jsx";
import { normalizeEvmAddress } from "../utils/evmAddress.js";
import { redirectToJoin } from "../utils/identityReadiness.js";
import {
  getSocialIdentityAaAddress,
  hasUsableSocialIdentityPayload,
} from "../utils/socialIdentityPayload.js";
import {
  completeMintOnboardingAfterConfirmation,
  createMintOperationFreshnessPredicate,
  evaluateMintFreshness,
} from "../utils/mintIdentityCompletion.js";
import {
  MINT_RECOVERY_PHASE,
  classifyMintRecoveryAction,
  createMintRecoveryRecord,
  mintRecoveryBlocksNewCreate,
  upgradeMintRecoveryToConfirmedPending,
} from "../utils/mintIdentityRecovery.js";

const CONTENT = {
  en: {
    title: "Create Your Web3Edu Identity",
    subtitle:
      "Create your on-chain Web3Edu Identity — no wallet required.",
    stepTitle: "Identity Setup",
    steps: ["Owner Key", "Create Profile", "Welcome"],
    buttonIdle: "Create Profile",
    buttonGoDashboard: "Go to Dashboard",
    buttonBusy: "Creating...",
    buttonRetryVerify: "Retry verification",
    buttonResumeSubmitted: "Check transaction status",
    statusMinting: "Creating your profile…",
    statusPendingVerification:
      "Transaction confirmed. Waiting for identity verification…",
    statusSubmittedRecovery:
      "A profile transaction was already submitted. Checking status will not create a new mint.",
    statusReconnectRecovery:
      "Reconnect the original wallet to finish identity setup. Creating a new profile is blocked until this completes or fails.",
    statusSocialBlocksRecovery:
      "A Web3Edu account session is active. Wallet mint recovery will not be applied to the social identity.",
    statusPersistedContextChanged:
      "Identity was saved for the minting wallet, but this session no longer matches. Navigation was skipped to preserve isolation.",
    errors: {
      generic: "Profile creation failed.",
      verifyFailed:
        "Could not verify your identity. Check your connection and try again.",
      staleContext:
        "Wallet or account context changed during setup. Your transaction may still complete on-chain — reconnect the original account and continue recovery.",
      pendingVerification:
        "Your profile transaction confirmed, but identity verification is still pending. Retry verification without creating a new profile.",
      duplicateCreateBlocked:
        "A previous profile transaction is still in recovery. Use status check / verification instead of creating again.",
    },
  },
  gr: {
    title: "Δημιούργησε το Web3Edu Identity σου",
    subtitle:
      "Δημιούργησε την on-chain Web3Edu Identity σου — χωρίς wallet.",
    stepTitle: "Ρύθμιση Ταυτότητας",
    steps: ["Owner Key", "Δημιουργία Προφίλ", "Καλωσόρισμα"],
    buttonIdle: "Δημιούργησε Προφίλ",
    buttonGoDashboard: "Πίνακας ελέγχου",
    buttonBusy: "Δημιουργείται…",
    buttonRetryVerify: "Επανάληψη επαλήθευσης",
    buttonResumeSubmitted: "Έλεγχος κατάστασης συναλλαγής",
    statusMinting: "Δημιουργία προφίλ…",
    statusPendingVerification:
      "Η συναλλαγή επιβεβαιώθηκε. Αναμονή επαλήθευσης ταυτότητας…",
    statusSubmittedRecovery:
      "Έχει ήδη υποβληθεί συναλλαγή προφίλ. Ο έλεγχος κατάστασης δεν δημιουργεί νέο mint.",
    statusReconnectRecovery:
      "Επανασύνδεσε το αρχικό πορτοφόλι για να ολοκληρώσεις τη ρύθμιση. Η νέα δημιουργία είναι μπλοκαρισμένη μέχρι να ολοκληρωθεί ή να αποτύχει.",
    statusSocialBlocksRecovery:
      "Υπάρχει ενεργή συνεδρία λογαριασμού Web3Edu. Η ανάκτηση mint πορτοφολιού δεν εφαρμόζεται στην social ταυτότητα.",
    statusPersistedContextChanged:
      "Η ταυτότητα αποθηκεύτηκε για το πορτοφόλι mint, αλλά η συνεδρία δεν ταιριάζει πια. Η πλοήγηση παραλείφθηκε για απομόνωση.",
    errors: {
      generic: "Η δημιουργία προφίλ απέτυχε.",
      verifyFailed:
        "Δεν ήταν δυνατή η επαλήθευση της ταυτότητας. Έλεγξε τη σύνδεση και δοκίμασε ξανά.",
      staleContext:
        "Το πορτοφόλι ή το πλαίσιο λογαριασμού άλλαξε κατά τη ρύθμιση. Η συναλλαγή μπορεί να ολοκληρωθεί on-chain — επανασύνδεσε τον αρχικό λογαριασμό και συνέχισε την ανάκτηση.",
      pendingVerification:
        "Η συναλλαγή προφίλ επιβεβαιώθηκε, αλλά η επαλήθευση ταυτότητας εκκρεμεί. Επανάλαβε την επαλήθευση χωρίς νέα δημιουργία προφίλ.",
      duplicateCreateBlocked:
        "Προηγούμενη συναλλαγή προφίλ είναι σε ανάκτηση. Χρησιμοποίησε έλεγχο κατάστασης / επαλήθευση αντί για νέα δημιουργία.",
    },
  },
};

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function pickSmartAccount(payload) {
  if (!payload || typeof payload !== "object") return null;
  return (
    payload.smartAccount ??
    payload.smartAccountAddress ??
    payload.identityAddress ??
    payload.account ??
    payload.tokenHolder ??
    null
  );
}

/**
 * Canonical checksummed owner EOA for mint/sign (MetaMask vs local ephemeral).
 * Uses persisted wallet session when wagmi has not re-hydrated yet (avoids ephemeral owner + `invalid_owner` on first click).
 * @param {{ address?: string, isConnected: boolean, lang: string }}
 */
async function resolveSigningOwner({ address, isConnected, lang }) {
  let wagmiOwner = null;
  if (isConnected && address && typeof address === "string") {
    try {
      wagmiOwner = ethers.getAddress(address);
    } catch {
      wagmiOwner = null;
    }
  }
  const sessionOwner = readConnectedEoaAddress();
  const useInjected = wagmiOwner != null || sessionOwner != null;

  if (useInjected) {
    if (!window?.ethereum) {
      throw new Error(
        lang === "gr"
          ? "Δεν βρέθηκε πάροχος πορτοφολιού (window.ethereum)."
          : "No injected wallet (window.ethereum) available to sign."
      );
    }
    const provider = new ethers.BrowserProvider(window.ethereum);
    const messageSigner = await provider.getSigner();
    const signerOwner = ethers.getAddress(await messageSigner.getAddress());

    if (
      wagmiOwner != null &&
      signerOwner.toLowerCase() !== wagmiOwner.toLowerCase()
    ) {
      throw new Error(
        lang === "gr"
          ? "Το ενεργό πορτοφόλι στο MetaMask δεν ταιριάζει με το συνδεδεμένο λογαριασμό της εφαρμογής."
          : "Active wallet does not match the connected app account. Switch account or reconnect."
      );
    }
    if (
      wagmiOwner == null &&
      sessionOwner != null &&
      signerOwner.toLowerCase() !== sessionOwner.toLowerCase()
    ) {
      throw new Error(
        lang === "gr"
          ? "Χρησιμοποίησε το ίδιο λογαριασμό MetaMask με αυτόν που συνδέθηκες στην εφαρμογή."
          : "Use the same MetaMask account you connected with in this app."
      );
    }

    return { owner: signerOwner, signerType: "eoa", messageSigner };
  }

  const ownerWallet = getOwnerWallet();
  const owner = ethers.getAddress(ownerWallet.address);
  return { owner, signerType: "local", messageSigner: ownerWallet };
}

function pickReceiptTxHash(receipt) {
  const candidates = [
    receipt?.txHash,
    receipt?.transactionHash,
    receipt?.hash,
    receipt?.result?.txHash,
    receipt?.result?.transactionHash,
    receipt?.result?.hash,
  ];
  for (const value of candidates) {
    if (typeof value === "string" && value.startsWith("0x") && value.length >= 10)
      return value;
  }
  return null;
}

const MINT_STAGE = {
  IDLE: "idle",
  SUBMITTED: "submitted",
  WAITING_INCLUSION: "waiting_inclusion",
  CONFIRMED: "confirmed",
  PENDING_VERIFICATION: "pending_verification",
  FAILED: "failed",
  STALE: "stale",
};

const RECEIPT_POLL_TIMEOUT_MS = 14_000;

/**
 * Read execution / tx status from bundler + custom API shapes (order: deepest receipt first).
 */
function getReceiptStatusValue(receipt) {
  if (!receipt || typeof receipt !== "object") return undefined;

  const candidates = [
    receipt?.receipt?.receipt?.status,
    receipt.receipt?.status,
    receipt.receipt?.executionStatus,
    receipt.transactionReceipt?.status,
    receipt.transaction_receipt?.status,
    receipt.executionReceipt?.status,
    receipt.execution_receipt?.status,
    receipt.userOpReceipt?.receipt?.status,
    receipt.user_op_receipt?.receipt?.status,
    receipt.result?.receipt?.status,
    receipt.result?.transactionReceipt?.status,
    receipt.result?.transaction_receipt?.status,
    receipt.result?.executionReceipt?.status,
    receipt.result?.status,
    receipt.data?.receipt?.status,
    receipt.data?.status,
    receipt.executionStatus,
    receipt.execution_status,
    receipt.receiptStatus,
    receipt.receipt_status,
    receipt.status,
  ];

  for (const value of candidates) {
    if (value !== undefined && value !== null && value !== "") return value;
  }
  return undefined;
}

function normalizeStatusToInt(status) {
  if (status === true) return 1;
  if (status === false) return 0;
  if (typeof status === "bigint") return Number(status);
  if (typeof status === "number" && Number.isFinite(status)) return status;
  if (typeof status === "string") {
    const t = status.trim().toLowerCase();
    if (/^0x[0-9a-f]+$/i.test(t)) {
      const n = Number.parseInt(t, 16);
      return Number.isFinite(n) ? n : NaN;
    }
    if (t === "1" || t === "0") return Number(t);
  }
  return NaN;
}

/** Success only from normalized on-chain-style status (1), not backend booleans. */
function isReceiptSuccess(receipt) {
  const raw = getReceiptStatusValue(receipt);
  const n = normalizeStatusToInt(raw);
  if (n === 1) return true;
  return false;
}

/** Failure only from explicit on-chain-style failure (0). */
function isReceiptFailure(receipt) {
  const raw = getReceiptStatusValue(receipt);
  const n = normalizeStatusToInt(raw);
  if (n === 0) return true;
  return false;
}

export default function MintIdentity({ lang = "en" }) {
  const t = useMemo(() => CONTENT[lang] || CONTENT.en, [lang]);
  const navigate = useNavigate();
  const { address, isConnected } = useAccount();
  const wagmiConfig = useConfig();
  const { commitVerifiedWalletIdentity, isIdentityReady: identityReady } = useIdentity();
  const { socialIdentity, isOidcAuthenticated } = useSocialIdentity();
  const location = useLocation();
  const [isMinting, setIsMinting] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);
  const [mintStage, setMintStage] = useState(MINT_STAGE.IDLE);
  const [error, setError] = useState(null);
  const [resolvedDebug, setResolvedDebug] = useState(null);
  const [longWait, setLongWait] = useState(false);
  /** Prefetch via resolve so the CTA reflects indexed identity (not build-only). */
  const [alreadyMintedPreview, setAlreadyMintedPreview] = useState(null);
  const [mintRecovery, setMintRecovery] = useState(null);

  const mintOpSeqRef = useRef(0);
  const mintAbortRef = useRef(null);
  const mintRecoveryRef = useRef(null);
  const hasActiveSocialAa = Boolean(
    isOidcAuthenticated &&
      hasUsableSocialIdentityPayload(socialIdentity) &&
      normalizeEvmAddress(getSocialIdentityAaAddress(socialIdentity))
  );
  const mintLiveRef = useRef({
    isOidcAuthenticated: false,
    hasActiveSocialAa: false,
  });
  mintLiveRef.current = {
    isOidcAuthenticated: Boolean(isOidcAuthenticated),
    hasActiveSocialAa,
  };

  const invalidateMintOperations = useCallback(() => {
    mintOpSeqRef.current += 1;
    if (mintAbortRef.current) {
      try {
        mintAbortRef.current.abort();
      } catch {
        /* ignore */
      }
      mintAbortRef.current = null;
    }
  }, []);

  useEffect(() => {
    invalidateMintOperations();
  }, [address, isOidcAuthenticated, hasActiveSocialAa, invalidateMintOperations]);

  useEffect(() => {
    return () => {
      invalidateMintOperations();
    };
  }, [invalidateMintOperations]);

  useEffect(() => {
    if (!identityReady) return;
    const p = location.pathname || "";
    if (p !== "/mint-identity" && p !== "/mint-identity-gr") return;
    navigate(p === "/mint-identity-gr" ? "/dashboard-gr" : "/dashboard", { replace: true });
  }, [identityReady, location.pathname, navigate]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { owner: previewOwner } = await resolveSigningOwner({
          address,
          isConnected,
          lang,
        });
        const previewOwnerNorm = normalizeEvmAddress(previewOwner);
        if (!previewOwnerNorm) {
          if (import.meta.env.DEV) {
            // eslint-disable-next-line no-console -- dev-only guard
            console.warn("Skipping preview resolve — invalid owner");
          }
          if (!cancelled) setAlreadyMintedPreview(false);
          return;
        }
        const first = await resolveIdentity({ owner: previewOwnerNorm });
        if (!first) {
          if (import.meta.env.DEV) {
            // eslint-disable-next-line no-console -- dev-only guard
            console.warn("Skipping preview resolve — owner resolve returned null");
          }
          if (!cancelled) setAlreadyMintedPreview(false);
          return;
        }
        if (cancelled) return;

        let anchor = normalizeEvmAddress(
          first?.identityAddress ?? first?.smartAccount
        );
        if (!anchor) {
          anchor = normalizeEvmAddress(pickSmartAccountFromPayload(first));
        }
        if (!anchor) {
          if (import.meta.env.DEV) {
            // eslint-disable-next-line no-console -- dev-only guard
            console.warn("Skipping preview resolve — no smartAccount from owner");
          }
          if (!cancelled) setAlreadyMintedPreview(false);
          return;
        }

        const previewResolved = await resolveIdentity({
          address: anchor,
          owner: previewOwnerNorm,
          includeOwnerWithAddress: true,
        });
        if (!previewResolved) {
          if (!cancelled) setAlreadyMintedPreview(false);
          return;
        }
        if (import.meta.env.DEV) {
          console.log("PREVIEW RESOLVE", {
            owner: previewOwnerNorm,
            identity: previewResolved?.identityAddress,
            tokenId: previewResolved?.tokenId ?? previewResolved?.token_id,
            alreadyMinted: previewResolved?.alreadyMinted,
          });
        }
        if (!cancelled) {
          const isMinted =
            previewResolved?.alreadyMinted === true ||
            previewResolved?.tokenId != null ||
            previewResolved?.token_id != null;
          setAlreadyMintedPreview(isMinted);
        }
      } catch {
        if (!cancelled) setAlreadyMintedPreview(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [address, isConnected, lang]);

  const stageLabels = useMemo(
    () =>
      lang === "gr"
        ? {
            waiting: "Αναμονή για inclusion",
            confirmed: "Επιβεβαιώθηκε on-chain",
            pending: "Αναμονή επαλήθευσης",
          }
        : {
            waiting: "Waiting for inclusion",
            confirmed: "Confirmed on-chain",
            pending: "Pending verification",
          },
    [lang]
  );

  const activeStageLabel =
    mintStage === MINT_STAGE.PENDING_VERIFICATION
      ? stageLabels.pending
      : mintStage === MINT_STAGE.CONFIRMED
        ? stageLabels.confirmed
        : stageLabels.waiting;

  const beginMintOperation = useCallback(
    (requestOwner) => {
      if (mintAbortRef.current) {
        try {
          mintAbortRef.current.abort();
        } catch {
          /* ignore */
        }
      }
      const controller =
        typeof AbortController !== "undefined" ? new AbortController() : null;
      mintAbortRef.current = controller;
      const mySeq = ++mintOpSeqRef.current;
      const requestOwnerNorm = normalizeEvmAddress(requestOwner);
      const startedWithLiveWallet = Boolean(
        normalizeEvmAddress(getAccount(wagmiConfig).address) ||
          normalizeEvmAddress(address)
      );
      const requestOidcAuthenticated = Boolean(isOidcAuthenticated);
      const isOperationFresh = createMintOperationFreshnessPredicate({
        operationId: mySeq,
        getCurrentOperationId: () => mintOpSeqRef.current,
        requestOwner: requestOwnerNorm,
        getLiveOwner: () => normalizeEvmAddress(getAccount(wagmiConfig).address),
        requestOidcAuthenticated,
        getLiveOidcAuthenticated: () => mintLiveRef.current.isOidcAuthenticated,
        getLiveHasActiveSocialAa: () => mintLiveRef.current.hasActiveSocialAa,
        requireLiveOwner: startedWithLiveWallet,
      });
      return {
        mySeq,
        signal: controller?.signal,
        isOperationFresh,
        requestOwnerNorm,
        startedWithLiveWallet,
      };
    },
    [address, isOidcAuthenticated, wagmiConfig]
  );

  const storeMintRecovery = useCallback((recovery) => {
    mintRecoveryRef.current = recovery;
    setMintRecovery(recovery);
  }, []);

  const clearMintRecovery = useCallback(() => {
    mintRecoveryRef.current = null;
    setMintRecovery(null);
  }, []);

  const liveRecoveryContext = useCallback(() => {
    return {
      liveOwner: normalizeEvmAddress(getAccount(wagmiConfig).address),
      liveOidcAuthenticated: Boolean(mintLiveRef.current.isOidcAuthenticated),
      liveHasActiveSocialAa: Boolean(mintLiveRef.current.hasActiveSocialAa),
    };
  }, [wagmiConfig]);

  const recoveryAction = useMemo(
    () => classifyMintRecoveryAction(mintRecovery, liveRecoveryContext()),
    // liveRecoveryContext reads latest wagmi/OIDC; recompute when address/social change
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional live snapshot deps
    [mintRecovery, address, isOidcAuthenticated, hasActiveSocialAa, liveRecoveryContext]
  );

  const applyCompletionResult = useCallback(
    (completion, { anchor, owner, signerType, successPath, build, requireLiveOwner = true }) => {
      if (completion.status === "completed") {
        clearMintRecovery();
        setError(null);
        setMintStage(MINT_STAGE.CONFIRMED);
        setIsMinting(false);
        setIsVerifying(false);
        setResolvedDebug((prev) =>
          prev
            ? {
                ...prev,
                resolveVerified: true,
                resolvedTokenId:
                  completion.patch?.tokenId ??
                  completion.resolved?.tokenId ??
                  completion.resolved?.token_id ??
                  null,
              }
            : prev
        );
        return;
      }

      if (completion.status === "persisted_navigation_blocked") {
        // Persistence committed — do not claim discard; block navigation already handled.
        clearMintRecovery();
        setMintStage(MINT_STAGE.CONFIRMED);
        setIsMinting(false);
        setIsVerifying(false);
        setError(t.statusPersistedContextChanged);
        setResolvedDebug((prev) =>
          prev
            ? {
                ...prev,
                resolveVerified: true,
                persistenceCommitted: true,
                navigationAuthorized: false,
                resolvedTokenId:
                  completion.patch?.tokenId ??
                  completion.resolved?.tokenId ??
                  completion.resolved?.token_id ??
                  null,
              }
            : prev
        );
        return;
      }

      if (completion.status === "pending_verification" || completion.status === "invalid_anchor") {
        storeMintRecovery(
          createMintRecoveryRecord({
            phase: MINT_RECOVERY_PHASE.CONFIRMED_PENDING_VERIFICATION,
            requestOwner: owner,
            anchor,
            signerType,
            buildOwner: build?.owner ?? owner,
            successPath,
            requireLiveOwner,
          })
        );
        setMintStage(MINT_STAGE.PENDING_VERIFICATION);
        setIsMinting(false);
        setIsVerifying(false);
        setError(t.errors.pendingVerification);
        return;
      }

      if (completion.status === "stale" || completion.status === "aborted") {
        setMintStage(MINT_STAGE.STALE);
        setIsMinting(false);
        setIsVerifying(false);
        setError(t.errors.staleContext);
        // Keep/upgrade recovery when we have initiating context — never silently discard.
        const existing = mintRecoveryRef.current;
        if (existing && mintRecoveryBlocksNewCreate(existing)) {
          storeMintRecovery(
            upgradeMintRecoveryToConfirmedPending(existing, { anchor }) ?? existing
          );
        } else if (owner) {
          storeMintRecovery(
            createMintRecoveryRecord({
              phase: anchor
                ? MINT_RECOVERY_PHASE.CONFIRMED_PENDING_VERIFICATION
                : MINT_RECOVERY_PHASE.SUBMITTED_UNCONFIRMED,
              requestOwner: owner,
              anchor,
              signerType,
              buildOwner: build?.owner ?? owner,
              successPath,
              requireLiveOwner,
            })
          );
        }
        return;
      }

      setMintStage(MINT_STAGE.FAILED);
      setIsMinting(false);
      setIsVerifying(false);
      setError(t.errors.verifyFailed);
    },
    [
      clearMintRecovery,
      storeMintRecovery,
      t.errors.pendingVerification,
      t.errors.staleContext,
      t.errors.verifyFailed,
      t.statusPersistedContextChanged,
    ]
  );

  const runVerifiedOnboarding = useCallback(
    async ({
      anchor,
      owner,
      signerType,
      build,
      successPath,
      signal,
      isOperationFresh,
      requireLiveOwner = true,
    }) => {
      const completion = await completeMintOnboardingAfterConfirmation({
        anchor,
        owner,
        buildOwner: build?.owner ?? owner,
        signerType,
        commitVerifiedWalletIdentity,
        navigateOnSuccess: () => navigate(successPath),
        resolveIdentity,
        signal,
        isOperationFresh,
        sleep,
      });
      applyCompletionResult(completion, {
        anchor,
        owner,
        signerType,
        successPath,
        build,
        requireLiveOwner,
      });
      return completion;
    },
    [applyCompletionResult, navigate, commitVerifiedWalletIdentity]
  );

  const markSubmittedRecovery = useCallback(
    ({
      owner,
      anchor,
      submittedHash,
      signerType,
      buildOwner,
      successPath,
      requireLiveOwner,
      requestOidcAuthenticated,
      phase = MINT_RECOVERY_PHASE.SUBMITTED_UNCONFIRMED,
    }) => {
      const record = createMintRecoveryRecord({
        phase,
        requestOwner: owner,
        anchor,
        submittedHash,
        signerType,
        buildOwner,
        successPath,
        requireLiveOwner,
        requestOidcAuthenticated,
      });
      if (record) storeMintRecovery(record);
      return record;
    },
    [storeMintRecovery]
  );

  const handleResumeRecovery = async () => {
    const recovery = mintRecoveryRef.current;
    if (!recovery) return;

    const decision = classifyMintRecoveryAction(recovery, liveRecoveryContext());
    if (
      decision.action !== "retry_verification" &&
      decision.action !== "reconcile_submitted"
    ) {
      setError(
        decision.action === "block_create_social_takeover"
          ? t.statusSocialBlocksRecovery
          : t.statusReconnectRecovery
      );
      setMintStage(MINT_STAGE.STALE);
      return;
    }

    setError(null);
    setIsVerifying(true);
    const op = beginMintOperation(recovery.requestOwner);
    if (!op.requestOwnerNorm) {
      setIsVerifying(false);
      setError(t.errors.verifyFailed);
      return;
    }

    try {
      const gate = evaluateMintFreshness({
        signal: op.signal,
        isOperationFresh: op.isOperationFresh,
      });
      if (gate !== "ok") {
        setMintStage(MINT_STAGE.STALE);
        setError(t.errors.staleContext);
        return;
      }

      let anchor = recovery.anchor;
      let phase = recovery.phase;

      if (phase === MINT_RECOVERY_PHASE.SUBMITTED_UNCONFIRMED) {
        // Reconcile inclusion without submitting a new UserOp.
        if (recovery.submittedHash) {
          let receipt = null;
          try {
            receipt = await getUserOpReceipt({
              hash: recovery.submittedHash,
              signal: op.signal,
            });
          } catch {
            receipt = null;
          }

          {
            const g = evaluateMintFreshness({
              signal: op.signal,
              isOperationFresh: op.isOperationFresh,
            });
            if (g !== "ok") {
              setMintStage(MINT_STAGE.STALE);
              setError(t.errors.staleContext);
              return;
            }
          }

          if (receipt && isReceiptFailure(receipt)) {
            clearMintRecovery();
            setMintStage(MINT_STAGE.FAILED);
            setError(
              receipt?.reason ??
                receipt?.error ??
                receipt?.result?.reason ??
                "UserOp execution failed"
            );
            return;
          }

          if (receipt && isReceiptSuccess(receipt)) {
            const receiptSa =
              receipt?.smartAccount ??
              receipt?.smartAccountAddress ??
              recovery.anchor;
            anchor = normalizeEvmAddress(receiptSa) ?? recovery.anchor;
            const upgraded = upgradeMintRecoveryToConfirmedPending(recovery, {
              anchor,
            });
            storeMintRecovery(upgraded);
            phase = MINT_RECOVERY_PHASE.CONFIRMED_PENDING_VERIFICATION;
          } else {
            // Still unconfirmed — keep recovery, do not mint, do not claim minted.
            setMintStage(MINT_STAGE.STALE);
            setError(t.statusSubmittedRecovery);
            return;
          }
        } else if (!anchor) {
          setMintStage(MINT_STAGE.STALE);
          setError(t.statusSubmittedRecovery);
          return;
        } else {
          // Have counterfactual/build anchor but no receipt yet — verification-only attempt.
          const upgraded = upgradeMintRecoveryToConfirmedPending(recovery, {
            anchor,
          });
          storeMintRecovery(upgraded);
          phase = MINT_RECOVERY_PHASE.CONFIRMED_PENDING_VERIFICATION;
        }
      }

      if (!anchor) {
        setMintStage(MINT_STAGE.PENDING_VERIFICATION);
        setError(t.errors.pendingVerification);
        return;
      }

      const successPath =
        recovery.successPath ||
        (lang === "gr" ? "/welcome-gr" : "/welcome");

      await runVerifiedOnboarding({
        anchor,
        owner: recovery.requestOwner,
        signerType: recovery.signerType,
        build: { owner: recovery.buildOwner },
        successPath,
        signal: op.signal,
        isOperationFresh: op.isOperationFresh,
        requireLiveOwner: recovery.requireLiveOwner,
      });
      void phase;
    } catch (err) {
      console.error(err);
      setMintStage(MINT_STAGE.PENDING_VERIFICATION);
      setError(err?.message || t.errors.verifyFailed);
    } finally {
      setIsVerifying(false);
    }
  };

  const handleCreateProfile = async () => {
    // Blind duplicate Create is blocked while in-session recovery is active.
    const existingDecision = classifyMintRecoveryAction(
      mintRecoveryRef.current,
      liveRecoveryContext()
    );
    if (existingDecision.blocksNewCreate) {
      setError(t.errors.duplicateCreateBlocked);
      setMintStage(MINT_STAGE.STALE);
      return;
    }

    let submittedForOwner = null;
    try {
      setError(null);
      setResolvedDebug(null);
      setLongWait(false);
      setIsMinting(true);
      setMintStage(MINT_STAGE.IDLE);

      const { owner, signerType, messageSigner } = await resolveSigningOwner({
        address,
        isConnected,
        lang,
      });

      const op = beginMintOperation(owner);
      if (!op.requestOwnerNorm) {
        throw new Error(t.errors.generic);
      }

      {
        const gate = evaluateMintFreshness({
          signal: op.signal,
          isOperationFresh: op.isOperationFresh,
        });
        if (gate !== "ok") {
          setMintStage(MINT_STAGE.STALE);
          setError(t.errors.staleContext);
          return;
        }
      }

      const build = await buildUserOp({ owner });
      {
        const gate = evaluateMintFreshness({
          signal: op.signal,
          isOperationFresh: op.isOperationFresh,
        });
        if (gate !== "ok") {
          setMintStage(MINT_STAGE.STALE);
          setError(t.errors.staleContext);
          return;
        }
      }

      const userOp = build?.userOp;
      const userOpHash = build?.userOpHash;
      const hasMintUserOp =
        userOp &&
        typeof userOp === "object" &&
        typeof userOpHash === "string" &&
        userOpHash.startsWith("0x");

      setResolvedDebug({
        owner,
        alreadyMinted: Boolean(build?.alreadyMinted),
        version: build?.version ?? build?.identityVersion ?? null,
        smartAccount:
          build?.smartAccount ??
          build?.smartAccountAddress ??
          build?.account ??
          null,
        tokenId: build?.tokenId ?? build?.token_id ?? null,
        userOpHash: build?.userOpHash ?? null,
        deployed: build?.deployed ?? build?.isDeployed ?? null,
      });

      const welcomePath = lang === "gr" ? "/welcome-gr" : "/welcome";
      const dash = lang === "gr" ? "/dashboard-gr" : "/dashboard";

      // Skip submit only when there is nothing to sign. If the API sets
      // alreadyMinted but still returns a UserOp, we must run the chain flow.
      if (build?.alreadyMinted === true && !hasMintUserOp) {
        const anchor = normalizeEvmAddress(pickSmartAccount(build));
        if (!anchor) {
          if (import.meta.env.DEV) {
            // eslint-disable-next-line no-console -- dev-only guard
            console.warn("Skipping resolve — no smartAccount");
          }
          redirectToJoin();
          throw new Error(t.errors.verifyFailed);
        }

        await runVerifiedOnboarding({
          anchor,
          owner,
          signerType,
          build,
          successPath: dash,
          signal: op.signal,
          isOperationFresh: op.isOperationFresh,
          requireLiveOwner: op.startedWithLiveWallet,
        });
        return;
      }

      if (!hasMintUserOp) {
        throw new Error(build?.error || "Missing userOp or userOpHash from build");
      }

      {
        const gate = evaluateMintFreshness({
          signal: op.signal,
          isOperationFresh: op.isOperationFresh,
        });
        if (gate !== "ok") {
          setMintStage(MINT_STAGE.STALE);
          setError(t.errors.staleContext);
          return;
        }
      }

      const signature = await messageSigner.signMessage(ethers.getBytes(userOpHash));
      {
        const gate = evaluateMintFreshness({
          signal: op.signal,
          isOperationFresh: op.isOperationFresh,
        });
        if (gate !== "ok") {
          setMintStage(MINT_STAGE.STALE);
          setError(t.errors.staleContext);
          return;
        }
      }

      const signedUserOp = { ...userOp, signature };

      const submitted = await submitUserOp({ userOp: signedUserOp });
      const submittedHash =
        submitted?.userOpHash ??
        submitted?.hash ??
        submitted?.userOpHashSubmitted ??
        userOpHash;
      const buildAnchor = normalizeEvmAddress(pickSmartAccount(build));

      // H1: capture recovery immediately after submit — before any later stale exit.
      submittedForOwner = markSubmittedRecovery({
        owner,
        anchor: buildAnchor,
        submittedHash,
        signerType,
        buildOwner: build?.owner ?? owner,
        successPath: welcomePath,
        requireLiveOwner: op.startedWithLiveWallet,
        requestOidcAuthenticated: Boolean(isOidcAuthenticated),
        phase: MINT_RECOVERY_PHASE.SUBMITTED_UNCONFIRMED,
      });

      {
        const gate = evaluateMintFreshness({
          signal: op.signal,
          isOperationFresh: op.isOperationFresh,
        });
        if (gate !== "ok") {
          setMintStage(MINT_STAGE.STALE);
          setError(t.errors.staleContext);
          return;
        }
      }

      setMintStage(MINT_STAGE.WAITING_INCLUSION);
      setResolvedDebug((prev) =>
        prev
          ? {
              ...prev,
              userOpHash: submittedHash,
              submittedAt: new Date().toISOString(),
            }
          : prev
      );

      const started = Date.now();
      let lastReceipt = null;
      let delay = 800;
      let didSucceed = false;
      const timeoutMs = 180_000;
      let longWaitShown = false;

      const staleExitKeepRecovery = () => {
        setMintStage(MINT_STAGE.STALE);
        setError(t.errors.staleContext);
        if (submittedForOwner) storeMintRecovery(submittedForOwner);
      };

      while (Date.now() - started < timeoutMs) {
        {
          const gate = evaluateMintFreshness({
            signal: op.signal,
            isOperationFresh: op.isOperationFresh,
          });
          if (gate !== "ok") {
            staleExitKeepRecovery();
            return;
          }
        }

        if (Date.now() - started > 30000 && !longWaitShown) {
          longWaitShown = true;
          setLongWait(true);
        }

        let polled = null;
        const controller = new AbortController();
        const pollTimer = setTimeout(() => controller.abort(), RECEIPT_POLL_TIMEOUT_MS);
        try {
          polled = await getUserOpReceipt({
            hash: submittedHash,
            signal: controller.signal,
          });
        } catch {
          // not ready, network blip, or poll timeout — keep polling
        } finally {
          clearTimeout(pollTimer);
        }

        if (polled != null) {
          lastReceipt = polled;
        }

        if (op.isOperationFresh()) {
          setResolvedDebug((prev) =>
            prev
              ? {
                  ...prev,
                  lastReceiptCheckAt: new Date().toISOString(),
                }
              : prev
          );
        }

        if (!lastReceipt) {
          if (op.isOperationFresh()) {
            setMintStage(MINT_STAGE.WAITING_INCLUSION);
          }
          await sleep(2000);
          continue;
        }

        const receipt = lastReceipt;
        if (op.isOperationFresh()) {
          setMintStage(MINT_STAGE.WAITING_INCLUSION);
        }

        const txHash = pickReceiptTxHash(receipt);
        if (txHash && op.isOperationFresh()) {
          setResolvedDebug((prev) =>
            prev
              ? {
                  ...prev,
                  txHash,
                  receiptSeenAt: prev.receiptSeenAt ?? new Date().toISOString(),
                }
              : prev
          );
        }

        if (isReceiptSuccess(receipt)) {
          didSucceed = true;
          if (op.isOperationFresh()) {
            setMintStage(MINT_STAGE.CONFIRMED);
          }
          break;
        }

        if (isReceiptFailure(receipt)) {
          clearMintRecovery();
          submittedForOwner = null;
          setMintStage(MINT_STAGE.FAILED);
          const reason =
            receipt?.reason ??
            receipt?.error ??
            receipt?.result?.reason ??
            receipt?.result?.error ??
            "UserOp execution failed";
          throw new Error(reason);
        }

        await sleep(delay);
        delay = Math.min(Math.round(delay * 1.5), 4000);
      }

      {
        const gate = evaluateMintFreshness({
          signal: op.signal,
          isOperationFresh: op.isOperationFresh,
        });
        if (gate !== "ok") {
          staleExitKeepRecovery();
          return;
        }
      }

      if (!didSucceed) {
        // Inclusion timeout: keep submitted recovery — do not claim failure of mint definitively
        // beyond local poll timeout; user can reconcile later. Still block blind Create.
        setMintStage(MINT_STAGE.STALE);
        setError(t.statusSubmittedRecovery);
        if (submittedForOwner) storeMintRecovery(submittedForOwner);
        setIsMinting(false);
        return;
      }

      const smartAccount =
        lastReceipt?.smartAccount ??
        lastReceipt?.smartAccountAddress ??
        build.smartAccount ??
        build.smartAccountAddress ??
        build.account ??
        null;
      const anchor = normalizeEvmAddress(smartAccount);
      if (!anchor) {
        if (import.meta.env.DEV) {
          // eslint-disable-next-line no-console -- dev-only guard
          console.warn("Skipping resolve — no smartAccount");
        }
        if (submittedForOwner) {
          storeMintRecovery(
            upgradeMintRecoveryToConfirmedPending(submittedForOwner, {
              anchor: buildAnchor,
            }) ?? submittedForOwner
          );
        }
        redirectToJoin();
        throw new Error(t.errors.generic);
      }

      storeMintRecovery(
        upgradeMintRecoveryToConfirmedPending(submittedForOwner || mintRecoveryRef.current, {
          anchor,
        })
      );

      await runVerifiedOnboarding({
        anchor,
        owner,
        signerType,
        build,
        successPath: welcomePath,
        signal: op.signal,
        isOperationFresh: op.isOperationFresh,
        requireLiveOwner: op.startedWithLiveWallet,
      });
    } catch (err) {
      console.error(err);
      setLongWait(false);
      // Definitive local failure only clears recovery when we never submitted,
      // or receipt failure already cleared it. Keep submitted recovery otherwise.
      if (submittedForOwner && mintRecoveryBlocksNewCreate(mintRecoveryRef.current)) {
        setMintStage(MINT_STAGE.STALE);
        setError(err?.message || t.errors.staleContext);
      } else if (!submittedForOwner) {
        clearMintRecovery();
        setMintStage(MINT_STAGE.FAILED);
        setError(err?.message || t.errors.generic);
      } else {
        setMintStage((prev) =>
          prev === MINT_STAGE.STALE || prev === MINT_STAGE.PENDING_VERIFICATION
            ? prev
            : MINT_STAGE.FAILED
        );
        setError(err?.message || t.errors.generic);
      }
      setIsMinting(false);
    } finally {
      setIsMinting(false);
    }
  };

  return (
    <PageShell>
      <div
        className="min-h-[70vh] flex flex-col items-center justify-center text-center
px-6 sm:px-8 md:px-10 py-14
bg-gradient-to-br from-white via-slate-100 to-white
dark:from-[#0A0F1A] dark:via-[#120A1E]/90 dark:to-[#0A0F1A]
relative overflow-hidden rounded-3xl transition-colors duration-500"
      >
        <div
          className="absolute inset-0 bg-gradient-to-br 
from-[#8A57FF]/10 via-[#4ACBFF]/8 to-[#FF67D2]/10 
rounded-3xl dark:hidden"
        />

        <div className="absolute inset-0 pointer-events-none">
          <div
            className="absolute top-1/3 left-1/4 w-[300px] h-[300px]
bg-gradient-to-br from-[#C7B6FF]/40 via-[#AEE6FF]/30 to-[#FFC3EB]/40
blur-[120px] rounded-full dark:hidden"
          />
          <div
            className="absolute bottom-1/4 right-1/4 w-[260px] h-[260px]
bg-gradient-to-br from-[#AEE6FF]/30 via-[#FFC3EB]/40 to-[#C7B6FF]/30
blur-[110px] rounded-full dark:hidden"
          />
          <div className="absolute top-1/3 left-1/4 w-[260px] h-[260px] bg-[#4ACBFF]/20 blur-[110px] rounded-full hidden dark:block" />
          <div className="absolute bottom-1/3 right-1/4 w-[240px] h-[240px] bg-[#8A57FF]/18 blur-[100px] rounded-full hidden dark:block" />
        </div>

        <div className="relative z-20 max-w-xl w-full mb-12 flex flex-col items-center select-none">
          <h2 className="text-2xl font-bold text-slate-800 dark:text-white mb-4 tracking-tight">
            {t.stepTitle}
          </h2>
          <div className="w-24 h-1 mb-6 rounded-full bg-gradient-to-r from-[#8A57FF]/40 via-[#4ACBFF]/30 to-[#FF67D2]/40" />

          <div className="flex justify-between items-center w-full text-sm font-semibold text-slate-700 dark:text-gray-400">
            <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-gradient-to-br from-[#8A57FF]/15 via-[#4ACBFF]/10 to-[#FF67D2]/15 border border-[#8A57FF]/20 shadow-sm">
              <div className="flex items-center justify-center w-7 h-7 rounded-full bg-gradient-to-br from-[#8A57FF] via-[#4ACBFF] to-[#FF67D2] text-white font-bold shadow-md">
                1
              </div>
              <span className="text-slate-900 dark:text-white tracking-wide">{t.steps[0]}</span>
            </div>

            <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-gradient-to-br from-[#8A57FF]/15 via-[#4ACBFF]/10 to-[#FF67D2]/15 border border-[#8A57FF]/20 shadow-sm">
              <div className="flex items-center justify-center w-7 h-7 rounded-full bg-gradient-to-br from-[#8A57FF] via-[#4ACBFF] to-[#FF67D2] text-white font-bold shadow-md">
                2
              </div>
              <span className="text-slate-900 dark:text-white tracking-wide">{t.steps[1]}</span>
            </div>

            <div className="flex items-center gap-2 px-3 py-2 rounded-xl text-slate-600 dark:text-gray-400">
              <div className="flex items-center justify-center w-7 h-7 rounded-full bg-slate-200 dark:bg-white/15 text-slate-800 dark:text-white">
                3
              </div>
              <span className="tracking-wide">{t.steps[2]}</span>
            </div>
          </div>

          <div className="w-full h-px mt-6 bg-gradient-to-r from-transparent via-[#8A57FF]/40 to-transparent opacity-70" />
        </div>

        <div
          className="relative z-10 max-sm:px-6
bg-white/80 dark:bg-white/5
border border-slate-200/70 dark:border-white/15
shadow-[0_8px_24px_rgba(15,23,42,0.18)]
backdrop-blur-md rounded-3xl px-10 py-12
max-w-3xl w-full flex flex-col items-center animate-[fadeInUp_0.6s_ease-out] transition-colors duration-500"
        >
          <div className="mb-6 relative flex items-center justify-center">
            <div
              className="absolute w-40 h-40 rounded-full border-4 border-[#7F3DF1]/40 blur-[2px]
animate-[pulse_2.8s_ease-in-out_infinite]"
            />
            <div className="absolute w-44 h-44 rounded-full bg-[#33D6FF]/20 blur-[45px]" />
            <img
              src={identityIcon}
              alt="Identity Icon"
              className="w-28 h-28 opacity-95 drop-shadow-[0_0_14px_rgba(255,255,255,0.55)]
animate-[pulse_4s_ease-in-out_infinite]"
              loading="lazy"
            />
          </div>

          <h1 className="text-4xl font-extrabold text-slate-800 dark:text-white tracking-tight mt-4 mb-5 drop-shadow-[0_2px_4px_rgba(0,0,0,0.40)] relative z-10">
            {t.title}
          </h1>

          <p className="animate-[fadeIn_0.8s_ease-out] mt-3 text-lg text-slate-700 dark:text-white/90 max-w-md leading-relaxed dark:leading-loose tracking-wide drop-shadow-[0_2px_4px_rgba(0,0,0,0.45)] relative z-10">
            {t.subtitle}
          </p>

          <p className="animate-[fadeIn_0.8s_ease-out] mt-4 text-sm text-slate-600 dark:text-white/75 max-w-md leading-relaxed dark:leading-loose tracking-wide drop-shadow-[0_2px_4px_rgba(0,0,0,0.35)] relative z-10">
            {lang === "gr"
              ? "Το owner key δημιουργείται και παραμένει στον browser σου. Δεν αποστέλλεται ποτέ στο backend."
              : "Your owner key is generated and kept in your browser. It is never sent to the backend."}
          </p>

          <div className="flex items-center gap-2 mt-6 relative z-10">
            <div className="w-3 h-3 rounded-full bg-slate-300 dark:bg-white/25" />
            <div className="w-3 h-3 rounded-full bg-slate-900 dark:bg-white/90" />
            <div className="w-3 h-3 rounded-full bg-slate-300 dark:bg-white/25" />
          </div>

          <div className="mt-10 flex flex-col items-center">
            {recoveryAction.action === "retry_verification" ||
            recoveryAction.action === "reconcile_submitted" ? (
              <button
                type="button"
                onClick={() => void handleResumeRecovery()}
                disabled={isVerifying || isMinting}
                className={`px-6 py-3 rounded-xl
bg-gradient-to-r from-[#8A57FF] via-[#4ACBFF] to-[#FF67D2]
text-white font-semibold shadow-lg shadow-[#8A57FF]/30 tracking-wide
transition-all duration-300
${isVerifying || isMinting ? "opacity-50 cursor-not-allowed" : "hover:opacity-90 hover:scale-[1.02]"}`}
              >
                {isVerifying
                  ? t.buttonBusy
                  : recoveryAction.action === "reconcile_submitted"
                    ? t.buttonResumeSubmitted
                    : t.buttonRetryVerify}
              </button>
            ) : recoveryAction.blocksNewCreate ? (
              <button
                type="button"
                disabled
                className="px-6 py-3 rounded-xl bg-gradient-to-r from-[#8A57FF] via-[#4ACBFF] to-[#FF67D2] text-white font-semibold shadow-lg shadow-[#8A57FF]/30 tracking-wide opacity-50 cursor-not-allowed"
              >
                {t.buttonIdle}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleCreateProfile()}
                disabled={isMinting || isVerifying}
                className={`px-6 py-3 rounded-xl
bg-gradient-to-r from-[#8A57FF] via-[#4ACBFF] to-[#FF67D2]
text-white font-semibold shadow-lg shadow-[#8A57FF]/30 tracking-wide
transition-all duration-300
${isMinting || isVerifying ? "opacity-50 cursor-not-allowed" : "hover:opacity-90 hover:scale-[1.02]"}`}
              >
                {isMinting
                  ? t.buttonBusy
                  : alreadyMintedPreview === true
                    ? t.buttonGoDashboard
                    : t.buttonIdle}
              </button>
            )}

            {mintStage === MINT_STAGE.PENDING_VERIFICATION ? (
              <p className="mt-4 text-sm text-slate-600 dark:text-white/80 max-w-md">
                {t.statusPendingVerification}
              </p>
            ) : null}

            {recoveryAction.action === "reconcile_submitted" ? (
              <p className="mt-4 text-sm text-slate-600 dark:text-white/80 max-w-md">
                {t.statusSubmittedRecovery}
              </p>
            ) : null}

            {recoveryAction.action === "reconnect_required" ? (
              <p className="mt-4 text-sm text-slate-600 dark:text-white/80 max-w-md">
                {t.statusReconnectRecovery}
              </p>
            ) : null}

            {recoveryAction.action === "block_create_social_takeover" ? (
              <p className="mt-4 text-sm text-slate-600 dark:text-white/80 max-w-md">
                {t.statusSocialBlocksRecovery}
              </p>
            ) : null}

            {error && <p className="mt-4 text-red-400 text-sm max-w-md">{error}</p>}
          </div>

          {import.meta.env.DEV && resolvedDebug ? (
            <div className="mt-8 w-full max-w-xl rounded-2xl border border-slate-200/70 bg-white/70 p-4 text-left text-xs text-slate-700 shadow-sm dark:border-white/10 dark:bg-white/[0.06] dark:text-slate-200">
              <div className="mb-2 text-[10px] font-semibold uppercase tracking-[0.22em] text-slate-500 dark:text-slate-400">
                AA Debug
              </div>
              <div className="grid grid-cols-1 gap-2 font-mono">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-slate-500 dark:text-slate-400 font-sans">owner</span>
                  <span className="truncate max-w-[60%]">{resolvedDebug.owner ?? "—"}</span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-slate-500 dark:text-slate-400 font-sans">smartAccount</span>
                  <span className="truncate max-w-[60%]">{resolvedDebug.smartAccount ?? "—"}</span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-slate-500 dark:text-slate-400 font-sans">version</span>
                  <span>{resolvedDebug.version ?? "—"}</span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-slate-500 dark:text-slate-400 font-sans">tokenId</span>
                  <span>{resolvedDebug.tokenId ?? "—"}</span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-slate-500 dark:text-slate-400 font-sans">alreadyMinted</span>
                  <span>{String(resolvedDebug.alreadyMinted)}</span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-slate-500 dark:text-slate-400 font-sans">userOpHash</span>
                  <span className="truncate max-w-[60%]">{resolvedDebug.userOpHash ?? "—"}</span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-slate-500 dark:text-slate-400 font-sans">txHash</span>
                  <span className="truncate max-w-[60%]">{resolvedDebug.txHash ?? "—"}</span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-slate-500 dark:text-slate-400 font-sans">deployed</span>
                  <span>{resolvedDebug.deployed ?? "—"}</span>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </div>

      {isMinting && (
        <div
          className="fixed inset-0 z-50 flex flex-col items-center justify-center
backdrop-blur-lg bg-black/40 animate-fadeIn"
        >
          <div className="relative flex items-center justify-center mb-6">
            <div className="absolute w-40 h-40 rounded-full border-4 border-[#8A57FF]/40 animate-ping" />
            <div className="absolute w-48 h-48 rounded-full bg-gradient-to-br from-[#8A57FF]/30 via-[#4ACBFF]/25 to-[#FF67D2]/30 blur-2xl" />
            <img src={identityIcon} className="w-28 h-28 relative z-10 animate-pulse" loading="lazy" />
          </div>

          <p className="text-white text-xl font-semibold tracking-wide animate-pulse">
            {activeStageLabel}
          </p>

          {longWait && (
            <p className="mt-3 text-sm text-white/70">
              Still processing… you can safely refresh if needed.
            </p>
          )}

          <div className="mt-6 flex items-center gap-3 text-sm text-white/90">
            {[
              { id: MINT_STAGE.WAITING_INCLUSION, label: stageLabels.waiting },
              {
                id: MINT_STAGE.CONFIRMED,
                label:
                  mintStage === MINT_STAGE.PENDING_VERIFICATION
                    ? stageLabels.pending
                    : stageLabels.confirmed,
              },
            ].map((step, index) => {
              const isCompleted =
                (step.id === MINT_STAGE.WAITING_INCLUSION &&
                  (mintStage === MINT_STAGE.CONFIRMED ||
                    mintStage === MINT_STAGE.PENDING_VERIFICATION)) ||
                (step.id === MINT_STAGE.CONFIRMED && mintStage === MINT_STAGE.CONFIRMED);
              const isActive =
                mintStage === step.id ||
                (step.id === MINT_STAGE.CONFIRMED &&
                  mintStage === MINT_STAGE.PENDING_VERIFICATION);

              return (
                <div key={step.id} className="flex items-center gap-3">
                  <div className="flex items-center gap-2">
                    <div
                      className={`flex h-8 w-8 items-center justify-center rounded-full border text-xs font-semibold ${
                        isCompleted
                          ? "border-emerald-300 bg-emerald-400/20 text-emerald-100"
                          : isActive
                            ? "border-sky-300 bg-sky-400/20 text-sky-100"
                            : "border-white/25 bg-white/10 text-white/60"
                      }`}
                    >
                      {isCompleted ? "✓" : index + 1}
                    </div>
                    <span className={isCompleted || isActive ? "text-white" : "text-white/60"}>
                      {step.label}
                    </span>
                  </div>
                  {index < 1 ? <div className="h-px w-8 bg-white/25" /> : null}
                </div>
              );
            })}
          </div>

          {resolvedDebug?.txHash && (
            <a
              href={`https://blockexplorer.dimikog.org/tx/${resolvedDebug.txHash}`}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-4 text-sm text-blue-300 underline"
            >
              View transaction
            </a>
          )}
        </div>
      )}
    </PageShell>
  );
}
