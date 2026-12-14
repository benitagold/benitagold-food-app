
import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "برنامه غذایی روزانه بنیتاگلد",
  description: "ثبت و ارسال تعداد غذای روزانه گالری و دفتر بنیتاگلد",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="fa" dir="rtl">
      <body
        className="font-vazir text-ink antialiased"
        style={{
          backgroundImage: "url('/bg-tile.png')",
          backgroundRepeat: "repeat",
          backgroundSize: "300px",
        }}
      >
        {children}
      </body>
    </html>
  );
}
