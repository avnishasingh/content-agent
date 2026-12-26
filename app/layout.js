export const metadata = {
  title: "Weekly Content Agent",
  description: "Four AI agents that write a weekly content pack with sources.",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
