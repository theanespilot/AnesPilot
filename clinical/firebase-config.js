// Firebase web config for AnesPilot Clinical. These keys identify the project; they are not secrets.
// Access is enforced by the Firestore and Storage security rules.
export const firebaseConfig = {
  apiKey: "AIzaSyBOO700SJS31gInEO6WmCQsIIdVl5OBbv8",
  authDomain: "anespilot-clinical.firebaseapp.com",
  projectId: "anespilot-clinical",
  storageBucket: "anespilot-clinical.firebasestorage.app",
  messagingSenderId: "21679944021",
  appId: "1:21679944021:web:9b032b05e7d099cef37fdc",
  measurementId: "G-Z9JCN0DM3T"
};
// Emails that get the coordinator view. Must match the list in firestore.rules and storage.rules.
export const COORDINATOR_EMAILS = ["amauricio@westminsteru.edu", "andrew.jf.hape@gmail.com"];
