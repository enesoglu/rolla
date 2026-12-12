import { auth, signOut } from "../auth";
import { HomeScreen, homeScreenPropsForSession } from "./home-screen";

async function signOutToHome() {
  "use server";
  await signOut({ redirectTo: "/" });
}

export default async function HomePage() {
  const session = await auth();
  return <HomeScreen {...homeScreenPropsForSession(session, signOutToHome)} />;
}
