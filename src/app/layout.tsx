import type { Metadata } from "next";
import "./globals.css";
import AuthListener from "./_auth-listener";

export const metadata: Metadata = {
	title: "Inzikt — AI-kunskapsbas på svenska",
	description: "Fråga dina dokument. Få svar med källor. GDPR-säkert.",
};

export default function RootLayout({
	children,
}: Readonly<{
	children: React.ReactNode;
}>) {
	return (
		<html lang="sv">
			<body>
				{children}
				<AuthListener />
			</body>
		</html>
	);
}
