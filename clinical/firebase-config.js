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
// Coordinator sign-in slots. Each person signs in with a personal code only; the email below is an internal
// account name that is never shown or emailed. Must match the list in firestore.rules and storage.rules.
export const COORDINATORS = [
  {name: "Angela", email: "angela@coordinator.anespilot.com"},
  {name: "Andrew (testing)", email: "andrew@coordinator.anespilot.com"}
];
// Internal account names for students (student ID + PIN). Never emailed.
export const STUDENT_DOMAIN = "students.anespilot.com";
