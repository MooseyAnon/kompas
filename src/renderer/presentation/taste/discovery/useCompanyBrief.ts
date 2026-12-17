import { useEffect, useState } from 'react';
import { describeCompany } from '../../../api';

/** Answers already asked for this session, by company name. */
const asked = new Map<string, Promise<string | null>>();

/** The two-sentence "who are they?" for a company, once it's looked up. */
export function useCompanyBrief(company: string | null): string | null {
  const [brief, setBrief] = useState<string | null>(null);

  useEffect(() => {
    setBrief(null);
    const name = company?.trim();
    if (!name) return;

    const key = name.toLowerCase();
    let answer = asked.get(key);
    if (!answer) {
      answer = describeCompany(name).catch(() => null);
      asked.set(key, answer);
    }

    let current = true;
    void answer.then((text) => {
      if (current) setBrief(text);
    });
    return () => {
      current = false;
    };
  }, [company]);

  return brief;
}
