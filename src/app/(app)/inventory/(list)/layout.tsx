import { requireScreen } from "@/server/permissions";

/**
 * The permission is checked here, above the loading screen: a person who may not open this screen
 * gets "not found" at once (a real 404), and everyone else sees the loading screen while it is made.
 */
export default async function Layout({ children }: { children: React.ReactNode }) {
  await requireScreen("inventory");
  return children;
}
