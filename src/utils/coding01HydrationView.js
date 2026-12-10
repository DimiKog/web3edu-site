import { readCoding01AuthoritativeStatus } from "./coding01Eligibility.js";

/**
 * Pure helpers for restoring persisted Coding01 verification state in the UI.
 * Display/session restoration only — does not mutate backend or infer contracts.
 *
 * @param {object|null|undefined} status — GET /labs/coding01/status payload
 * @returns {object|null}
 */
export function applyCoding01Hydration(status) {
    const authoritative = readCoding01AuthoritativeStatus(status);
    if (!authoritative.ok) {
        return null;
    }

    // Legacy completed learners may lack active verification/attribution.
    if (authoritative.verified !== true) {
        if (authoritative.labCompleted !== true) {
            return null;
        }
        return {
            contractAddressInput: "",
            contractVerified: false,
            verificationResult: null,
            deploymentAttributed: false,
            deploymentAttributionResult: null,
            labCompleted: true,
            completionRequirementsMet: false,
            verificationResetEligible: false,
            verificationResetBlockReason: authoritative.verificationResetBlockReason,
        };
    }

    const contractAddress = authoritative.contractAddress || "";

    return {
        contractAddressInput: contractAddress,
        contractVerified: true,
        verificationResult: {
            contractAddress,
            verifiedAt: authoritative.verifiedAt ?? null,
            matchesTemplate: true,
            alreadyVerified: true,
            message: "Coding Lab 01 Counter contract verified.",
        },
        deploymentAttributed: authoritative.deploymentAttributed === true,
        deploymentAttributionResult:
            authoritative.deploymentAttributed === true
                ? {
                      alreadyAttributed: true,
                      contractAddress,
                      deployerAddress: authoritative.deployerAddress ?? null,
                      deploymentTxHash: authoritative.deploymentTxHash ?? null,
                  }
                : null,
        labCompleted: authoritative.labCompleted === true,
        completionRequirementsMet: authoritative.completionRequirementsMet === true,
        verificationResetEligible: authoritative.verificationResetEligible === true,
        verificationResetBlockReason: authoritative.verificationResetBlockReason,
    };
}

/**
 * Whether hydrated session should show deployment attribution without re-verify.
 * @param {object|null|undefined} hydration
 */
export function shouldShowDeploymentAttributionFromHydration(hydration) {
    return Boolean(
        hydration?.contractVerified &&
            hydration.deploymentAttributed !== true &&
            hydration.labCompleted !== true
    );
}
