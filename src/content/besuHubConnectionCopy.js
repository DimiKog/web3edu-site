export const BESU_HUB_SHARED_FIELDS = [
  "totalXp",
  "currentRank",
  "completedLabsCount",
  "earnedBadgesCount",
];

export const besuHubConnectionCopy = {
  en: {
    title: "Besu Hub",
    subtitle: "Connection approval",
    explanation:
      "Besu Hub can read a short educational summary from Web3Edu only after you approve this connection.",
    sharedHeading: "Shared summary fields",
    sharedFields: {
      totalXp: "Total XP",
      currentRank: "Current rank",
      completedLabsCount: "Completed labs count",
      earnedBadgesCount: "Earned badges count",
    },
    permissionLabel: "Permission",
    statusHeading: "Connection status",
    statusNone: "Not connected",
    statusActive: "Connected",
    statusRevoked: "Disconnected",
    approve: "Approve connection",
    disconnect: "Disconnect",
    cancel: "Cancel",
    back: "Back to Dashboard",
    signIn: "Sign in with Web3Edu Account",
    loading: "Checking connection status…",
    pendingApprove: "Approving connection…",
    pendingDisconnect: "Disconnecting…",
    unauthenticated:
      "Sign in with your Web3Edu Account to review this connection. Opening this page does not connect Besu Hub.",
    expiredTitle: "Your Web3Edu session expired",
    expiredBody: "Sign in again to review or change the Besu Hub connection.",
    walletOnlyTitle: "Web3Edu Account required",
    walletOnlyBody:
      "Besu Hub connection approval is available for learners signed in with a Web3Edu Account. Wallet-only access cannot approve this connection, and this page will not link an identity automatically.",
    unresolvedTitle: "Web3Edu identity is no longer eligible",
    unresolvedBody:
      "This signed-in account cannot read educational summary data. You can still disconnect an existing Besu Hub connection. This page will not link an identity automatically.",
    revokedWhileUnresolvedTitle: "Connection disconnected",
    revokedWhileUnresolvedBody:
      "The server confirmed that Besu Hub can no longer read the educational summary. This account is still not eligible to approve a new connection.",
    conflictTitle: "Connection unavailable",
    conflictBody:
      "This Web3Edu identity cannot be used for a Besu Hub connection right now. No connection was changed.",
    errorTitle: "Could not update the connection",
    errorBody: "The server did not confirm the request. Try again.",
    signInErrorTitle: "Sign-in could not start",
    signInErrorBody:
      "The Web3Edu identity service did not respond. Try signing in again.",
    retry: "Try again",
  },
  gr: {
    title: "Besu Hub",
    subtitle: "Έγκριση σύνδεσης",
    explanation:
      "Το Besu Hub μπορεί να διαβάσει μια σύντομη εκπαιδευτική σύνοψη από το Web3Edu μόνο αφού εγκρίνεις αυτή τη σύνδεση.",
    sharedHeading: "Κοινόχρηστα πεδία σύνοψης",
    sharedFields: {
      totalXp: "Συνολικό XP",
      currentRank: "Τρέχουσα κατάταξη",
      completedLabsCount: "Πλήθος ολοκληρωμένων labs",
      earnedBadgesCount: "Πλήθος badges",
    },
    permissionLabel: "Άδεια",
    statusHeading: "Κατάσταση σύνδεσης",
    statusNone: "Μη συνδεδεμένο",
    statusActive: "Συνδεδεμένο",
    statusRevoked: "Αποσυνδεδεμένο",
    approve: "Έγκριση σύνδεσης",
    disconnect: "Αποσύνδεση",
    cancel: "Ακύρωση",
    back: "Πίσω στον Πίνακα",
    signIn: "Σύνδεση με Web3Edu Account",
    loading: "Έλεγχος κατάστασης σύνδεσης…",
    pendingApprove: "Έγκριση σύνδεσης…",
    pendingDisconnect: "Αποσύνδεση…",
    unauthenticated:
      "Συνδέσου με Web3Edu Account για να ελέγξεις αυτή τη σύνδεση. Το άνοιγμα της σελίδας δεν συνδέει το Besu Hub.",
    expiredTitle: "Η συνεδρία Web3Edu έληξε",
    expiredBody: "Συνδέσου ξανά για να ελέγξεις ή να αλλάξεις τη σύνδεση με το Besu Hub.",
    walletOnlyTitle: "Απαιτείται Web3Edu Account",
    walletOnlyBody:
      "Η έγκριση σύνδεσης Besu Hub είναι διαθέσιμη για μαθητές που έχουν συνδεθεί με Web3Edu Account. Η πρόσβαση μόνο με πορτοφόλι δεν μπορεί να εγκρίνει αυτή τη σύνδεση και η σελίδα δεν συνδέει ταυτότητα αυτόματα.",
    unresolvedTitle: "Η ταυτότητα Web3Edu δεν είναι πλέον επιλέξιμη",
    unresolvedBody:
      "Αυτός ο συνδεδεμένος λογαριασμός δεν μπορεί να διαβάσει εκπαιδευτικά δεδομένα σύνοψης. Μπορείς ακόμη να αποσυνδέσεις μια υπάρχουσα σύνδεση Besu Hub. Η σελίδα δεν συνδέει ταυτότητα αυτόματα.",
    revokedWhileUnresolvedTitle: "Η σύνδεση αποσυνδέθηκε",
    revokedWhileUnresolvedBody:
      "Ο διακομιστής επιβεβαίωσε ότι το Besu Hub δεν μπορεί πλέον να διαβάσει την εκπαιδευτική σύνοψη. Αυτός ο λογαριασμός εξακολουθεί να μην είναι επιλέξιμος για νέα έγκριση σύνδεσης.",
    conflictTitle: "Η σύνδεση δεν είναι διαθέσιμη",
    conflictBody:
      "Αυτή η ταυτότητα Web3Edu δεν μπορεί να χρησιμοποιηθεί για σύνδεση Besu Hub αυτή τη στιγμή. Δεν άλλαξε καμία σύνδεση.",
    errorTitle: "Δεν ήταν δυνατή η ενημέρωση της σύνδεσης",
    errorBody: "Ο διακομιστής δεν επιβεβαίωσε το αίτημα. Δοκίμασε ξανά.",
    signInErrorTitle: "Η σύνδεση δεν ξεκίνησε",
    signInErrorBody:
      "Η υπηρεσία ταυτότητας Web3Edu δεν απάντησε. Δοκίμασε να συνδεθείς ξανά.",
    retry: "Δοκίμασε ξανά",
  },
};

export function getBesuHubConnectionCopy(lang = "en") {
  return lang === "gr" ? besuHubConnectionCopy.gr : besuHubConnectionCopy.en;
}
