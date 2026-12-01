import { useState, useEffect, useRef } from "react";
import { supabase } from "@/lib/supabaseClient";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { Loader2, ShieldCheck, Copy, Check, AlertTriangle, RotateCcw } from "lucide-react";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { REGEXP_ONLY_DIGITS } from "input-otp";

interface MfaSetupProps {
  onComplete?: () => void;
  onCancel?: () => void;
}

function buildFriendlyName(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const date = `${pad(now.getDate())}.${pad(now.getMonth() + 1)}.${now.getFullYear()}`;
  const time = `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
  return `HFX ${date} ${time}`;
}

function mapEnrollErrorToGerman(err: unknown): string {
  const raw = err instanceof Error ? err.message.toLowerCase() : "";
  if (raw.includes("network") || raw.includes("fetch") || raw.includes("timeout")) {
    return "Keine Verbindung zum Server. Bitte prüfen Sie Ihre Internetverbindung und starten Sie die Einrichtung neu.";
  }
  if (raw.includes("session") || raw.includes("jwt") || raw.includes("unauthorized") || raw.includes("authenticated")) {
    return "Ihre Sitzung ist abgelaufen. Bitte melden Sie sich erneut an und versuchen Sie es noch einmal.";
  }
  if (raw.includes("maximum") || raw.includes("limit") || raw.includes("already exists") || raw.includes("friendly name")) {
    return "Eine frühere unvollständige 2FA-Einrichtung blockiert den Vorgang. Bitte starten Sie die Einrichtung neu.";
  }
  return "Die 2FA-Einrichtung konnte nicht gestartet werden. Bitte starten Sie den Vorgang neu.";
}

export function MfaSetup({ onComplete, onCancel }: MfaSetupProps) {
  const [step, setStep] = useState<"enroll" | "verify" | "done" | "error">("enroll");
  const [qrCode, setQrCode] = useState("");
  const [secret, setSecret] = useState("");
  const [factorId, setFactorId] = useState("");
  const [otp, setOtp] = useState("");
  const [isVerifying, setIsVerifying] = useState(false);
  const [enrollError, setEnrollError] = useState("");
  const [copied, setCopied] = useState(false);
  const didInitRef = useRef(false);
  const { toast } = useToast();

  const startEnrollment = async () => {
    setStep("enroll");
    setEnrollError("");
    setQrCode("");
    setSecret("");
    setFactorId("");
    setOtp("");
    try {
      const { data: factorsData, error: listError } = await supabase.auth.mfa.listFactors();
      if (listError) throw listError;

      const allFactors = factorsData?.all ?? factorsData?.totp ?? [];
      const unverifiedTotpFactors = allFactors.filter(
        (factor) => factor.factor_type === "totp" && factor.status === "unverified"
      );

      for (const factor of unverifiedTotpFactors) {
        const { error: unenrollError } = await supabase.auth.mfa.unenroll({ factorId: factor.id });
        if (unenrollError) throw unenrollError;
      }

      const { data, error } = await supabase.auth.mfa.enroll({
        factorType: "totp",
        issuer: "HFX Dashboard",
        friendlyName: buildFriendlyName(),
      });
      if (error) throw error;
      setQrCode(data.totp.qr_code);
      setSecret(data.totp.secret);
      setFactorId(data.id);
      setStep("verify");
    } catch (err: unknown) {
      setEnrollError(mapEnrollErrorToGerman(err));
      setStep("error");
    }
  };

  const verifyOtp = async () => {
    if (otp.length !== 6) return;
    setIsVerifying(true);
    try {
      const { data: challengeData, error: challengeError } = await supabase.auth.mfa.challenge({ factorId });
      if (challengeError) throw challengeError;

      const { error: verifyError } = await supabase.auth.mfa.verify({
        factorId,
        challengeId: challengeData.id,
        code: otp,
      });
      if (verifyError) throw verifyError;

      setStep("done");
      toast({ title: "2FA aktiviert", description: "Zwei-Faktor-Authentifizierung wurde erfolgreich eingerichtet." });
      onComplete?.();
    } catch (err: unknown) {
      toast({
        title: "Falscher Code",
        description: "Der eingegebene Code ist ungültig. Bitte versuchen Sie es erneut.",
        variant: "destructive",
      });
      setOtp("");
    } finally {
      setIsVerifying(false);
    }
  };

  const copySecret = async () => {
    try {
      await navigator.clipboard.writeText(secret);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast({
        title: "Kopieren fehlgeschlagen",
        description: "Der Schlüssel konnte nicht kopiert werden. Bitte markieren und kopieren Sie ihn manuell.",
        variant: "destructive",
      });
    }
  };

  useEffect(() => {
    if (didInitRef.current) return;
    didInitRef.current = true;
    startEnrollment();
  }, []);

  if (step === "enroll") {
    return (
      <div className="flex items-center justify-center py-8">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    );
  }

  if (step === "error") {
    return (
      <div className="text-center py-6 space-y-4">
        <div className="mx-auto w-14 h-14 bg-destructive/10 rounded-full flex items-center justify-center">
          <AlertTriangle className="h-7 w-7 text-destructive" />
        </div>
        <div className="space-y-1">
          <h3 className="text-base font-semibold text-foreground">Einrichtung fehlgeschlagen</h3>
          <p className="text-sm text-muted-foreground">{enrollError}</p>
        </div>
        <div className="flex gap-2 pt-2">
          {onCancel && (
            <Button variant="outline" onClick={onCancel} className="flex-1">
              Abbrechen
            </Button>
          )}
          <Button onClick={startEnrollment} className="flex-1">
            <RotateCcw className="h-4 w-4 mr-2" />
            Neu starten
          </Button>
        </div>
      </div>
    );
  }

  if (step === "done") {
    return (
      <div className="text-center py-6 space-y-4">
        <div className="mx-auto w-16 h-16 bg-primary/10 rounded-full flex items-center justify-center">
          <ShieldCheck className="h-8 w-8 text-primary" />
        </div>
        <h3 className="text-lg font-semibold text-foreground">2FA aktiviert</h3>
        <p className="text-sm text-muted-foreground">
          Ihre Zwei-Faktor-Authentifizierung ist jetzt aktiv.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <h3 className="text-base font-semibold text-foreground">Authenticator-App einrichten</h3>
        <p className="text-sm text-muted-foreground">
          Scannen Sie den Code mit einer Authenticator-App, z. B. Microsoft Authenticator oder Google Authenticator. Auf dem iPhone können Sie auch die Kamera nutzen: Wenn die Passwörter-App fragt, wo der Code gespeichert werden soll, wählen Sie ‚Neuer Eintrag‘ und vergeben Sie den Namen ‚HFX Dashboard‘. Danach geben Sie hier den 6-stelligen Code ein.
        </p>
      </div>

      {qrCode && (
        <div className="flex flex-col items-center gap-4">
          <div className="p-3 bg-white border rounded-xl shadow-sm">
            <img src={qrCode} alt="2FA QR-Code" className="w-44 h-44" />
          </div>
          <div className="w-full">
            <Label className="text-xs text-muted-foreground mb-1 block">Manueller Schlüssel</Label>
            <div className="flex items-center gap-2">
              <code className="flex-1 text-xs bg-muted p-2 rounded font-mono break-all">
                {secret}
              </code>
              <Button variant="outline" size="icon" onClick={copySecret} className="shrink-0">
                {copied ? <Check className="h-4 w-4 text-primary" /> : <Copy className="h-4 w-4" />}
              </Button>
            </div>
          </div>
        </div>
      )}

      <div className="space-y-3">
        <Label>6-stelligen Code eingeben</Label>
        <div className="flex justify-center">
          <InputOTP
            maxLength={6}
            pattern={REGEXP_ONLY_DIGITS}
            value={otp}
            onChange={setOtp}
          >
            <InputOTPGroup>
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <InputOTPSlot key={i} index={i} />
              ))}
            </InputOTPGroup>
          </InputOTP>
        </div>
      </div>

      <div className="flex gap-2 pt-2">
        {onCancel && (
          <Button variant="outline" onClick={onCancel} disabled={isVerifying} className="flex-1">
            Abbrechen
          </Button>
        )}
        <Button onClick={verifyOtp} disabled={otp.length !== 6 || isVerifying} className="flex-1">
          {isVerifying ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}
          Bestätigen & Aktivieren
        </Button>
      </div>
    </div>
  );
}
