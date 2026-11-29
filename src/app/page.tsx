import { redirect } from "next/navigation";

// The home page is /home. Signed-out visitors are sent on to /login from there.
export default function Home() {
  redirect("/home");
}
