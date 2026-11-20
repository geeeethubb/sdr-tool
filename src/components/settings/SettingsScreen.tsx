"use client";
/**
 * /settings — concise provider status, a summary of the configured territory zones (edits and polygon coordinates
 * open on demand), and the admin CRM import with its preview.
 */
import { CrmImport } from "./CrmImport";
import { ProvidersPanel } from "./ProvidersPanel";
import { TerritoryEditor } from "./TerritoryEditor";
import s from "./settings.module.css";

export function SettingsScreen() {
  return (
    <main className="app-main">
      <h1>Settings</h1>
      <nav className={s.nav} aria-label="Settings sections">
        <a href="#providers">Providers</a>
        <a href="#territory">Territory</a>
        <a href="#crm-import">CRM import</a>
      </nav>

      <section id="providers" className={s.section} aria-labelledby="providers-h">
        <h2 id="providers-h">Providers</h2>
        <ProvidersPanel />
      </section>

      <section id="territory" className={s.section} aria-labelledby="territory-h">
        <h2 id="territory-h">Territory</h2>
        <p className={s.sectionLead}>Facilities count as in territory when their street address or location falls in one of these zones.</p>
        <TerritoryEditor />
      </section>

      <section id="crm-import" className={s.section} aria-labelledby="crm-h">
        <h2 id="crm-h">CRM import</h2>
        <p className={s.sectionLead}>Admin: upload a CRM export, check the preview and matches, then commit.</p>
        <CrmImport />
      </section>
    </main>
  );
}
