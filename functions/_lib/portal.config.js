/**
 * One file for the next practice. Office name, colors, sections, and
 * training modules live here. Pages Functions and the office page both
 * read it. Drive links are fallbacks only: the API includes them when a
 * section has no published file, and the page HTML does not.
 *
 * No patient data. No secrets.
 */
export const portalConfig = {
  officeName: "Dr. Alan S. Lee, DDS",
  portalTitle: "Office Resources",
  heroLabel: "Staff portal",
  heroSubtitle: "The HIPAA program, new patient forms, reports, and who to call — in one place.",
  supportName: "CC3PO",
  adminEmails: ["carloscbrls@gmail.com", "legal@cc3po.com"],
  supportPhone: "(209) 701-1137",
  supportPhoneHref: "tel:+12097011137",
  passPercent: 75,
  bucketName: "dralanlee-portal-files",
  databaseName: "dralanlee-portal",
  colors: {
    heroStart: "#082f49",
    heroEnd: "#075985",
    accent: "#0369a1",
    accentText: "#ffffff",
    ink: "#171717",
    muted: "#404040",
    surface: "#ffffff",
    canvas: "#fafafa",
    line: "#e5e5e5",
    soft: "#f0f9ff",
    danger: "#991b1b",
  },
  langs: [
    { id: "en", label: "English" },
    { id: "es", label: "Español" },
  ],
  sections: [
    {
      id: "hipaa-program",
      title: "HIPAA Program",
      lead: "We built and maintain your HIPAA security program and keep it current.",
      paragraphs: [
        "Start with 00 Start Here. That file tells you the order for the rest of the program.",
      ],
      todosTitle: "Top 3 to-dos",
      todos: [
        "Name a Privacy and Security Official.",
        "Answer the yellow-highlighted questions in the Security Risk Assessment.",
        "Sign the risk assessment and the policies manual.",
      ],
      media: true,
      fallbacks: [
        {
          title: "Open the HIPAA folder",
          href: "https://drive.google.com/drive/folders/1UozopG1basYC5bfsnXEEf-TAyokXMpzp",
          lang: "both",
        },
      ],
    },
    {
      id: "training",
      title: "Staff Security Training",
      paragraphs: ["Watch the training in English or Español, then take the quiz below."],
      media: true,
      fallbacks: [],
    },
    {
      id: "new-patient-forms",
      title: "New Patient Forms",
      paragraphs: ["Patients complete the packet on the website before they arrive."],
      pageHref: "/forms-library/",
      pageLabel: "Open the patient forms page",
      todosTitle: "Walkthrough materials",
      tip: "If a patient gets stuck, call the office.",
      media: true,
      fallbacks: [
        {
          title: "Walkthrough video (English)",
          href: "https://drive.google.com/file/d/1N_5SjJ_oW8SV0HOSkTFOokYh7RR9yv7m/view",
          lang: "en",
        },
        {
          title: "Video de orientación (Español)",
          href: "https://drive.google.com/file/d/1C9D7Fz9n9QEZQRFfxzmTQc66dpc8udM-/view",
          lang: "es",
        },
        {
          title: "Written guide (English)",
          href: "https://drive.google.com/file/d/1YpY_V7-7mfCFegxL3aWf5T9905Peafqn/view",
          lang: "en",
        },
        {
          title: "Guía escrita (Español)",
          href: "https://drive.google.com/file/d/19slcj0xeL0rTOnXXuNEbhy-9AjTo_JhX/view",
          lang: "es",
        },
      ],
    },
    {
      id: "monthly-reports",
      title: "Monthly Reports",
      cardTitle: "December 2026 report",
      paragraphs: ["This is file 08 in the HIPAA folder."],
      media: true,
      fallbacks: [
        {
          title: "Open December 2026 report",
          href: "https://docs.google.com/document/d/1X-tlDY6l3gtn02-ov83Cu5_xkOrjWyaMU4zCoJ_ABpc/view",
          lang: "both",
        },
      ],
    },
    {
      id: "remote-support",
      title: "Remote Support",
      noteTitle: "Coming soon",
      note: "A remote support link will be added here later.",
      media: false,
    },
  ],
  modules: [
    { id: "hipaa-policies", title: "HIPAA policies and risk assessment" },
    { id: "security-training", title: "Staff security training" },
    { id: "new-patient-forms", title: "New patient forms walkthrough" },
  ],
  quizzes: [
    { id: "security-training", title: "Staff security training quiz" },
  ],
};

