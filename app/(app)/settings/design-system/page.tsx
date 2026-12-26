import { ComponentLibrary } from "@/components/library";
import { PageHead } from "@/components/ui";
export const metadata = { title: "Design system" };
export default function Library() { return <><PageHead title="Design system" sub="Build every later module from these parts. Tokens live in styles/tokens.css." /><ComponentLibrary /></>; }
