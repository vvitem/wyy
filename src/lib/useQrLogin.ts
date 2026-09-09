import { useCallback, useEffect, useRef, useState } from "react";
import { authQrPoll, authQrStart } from "./api";

function qrStatusLabel(code: number): string {
  switch (code) {
    case 800:
      return "二维码已过期，请刷新";
    case 801:
      return "等待扫码…";
    case 802:
      return "已扫码，请在手机上确认";
    case 803:
      return "登录成功";
    case 8821:
      return "登录被拦截，请刷新二维码";
    default:
      return `状态码 ${code}`;
  }
}

type UseQrLoginOptions = {
  open: boolean;
  onAuthenticated: () => Promise<void>;
  onSuccess: () => void;
  onClose: () => void;
};

export function useQrLogin({
  open,
  onAuthenticated,
  onSuccess,
  onClose,
}: UseQrLoginOptions) {
  const [qrSvg, setQrSvg] = useState<string | null>(null);
  const [qrStatus, setQrStatus] = useState("准备二维码…");
  const [qrError, setQrError] = useState<string | null>(null);
  const pollRef = useRef<number | null>(null);
  const qrGenRef = useRef(0);
  const startQrRef = useRef<() => Promise<void>>(async () => undefined);
  const onAuthenticatedRef = useRef(onAuthenticated);
  const onSuccessRef = useRef(onSuccess);
  const onCloseRef = useRef(onClose);

  onAuthenticatedRef.current = onAuthenticated;
  onSuccessRef.current = onSuccess;
  onCloseRef.current = onClose;

  const stopPoll = useCallback(() => {
    if (pollRef.current != null) {
      window.clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, []);

  const cancelQr = useCallback(() => {
    qrGenRef.current += 1;
    stopPoll();
  }, [stopPoll]);

  const startQr = useCallback(async () => {
    const gen = ++qrGenRef.current;
    setQrError(null);
    setQrStatus("获取二维码…");
    setQrSvg(null);
    stopPoll();
    try {
      const start = await authQrStart();
      if (gen !== qrGenRef.current) return;
      setQrSvg(start.qrSvg);
      setQrStatus("等待扫码…");
      let finishing = false;
      pollRef.current = window.setInterval(async () => {
        if (finishing || gen !== qrGenRef.current) return;
        try {
          const result = await authQrPoll(start.unikey);
          if (gen !== qrGenRef.current) return;
          setQrStatus(qrStatusLabel(result.code));

          if (result.code === 800) {
            stopPoll();
            setQrError("二维码已过期，请刷新");
            return;
          }
          if (result.code === 8821) {
            stopPoll();
            setQrError(
              result.message ||
                "登录被风控拦截 (8821)。请点击「刷新二维码」后重试。",
            );
            return;
          }
          if (result.code === 803 || result.loggedIn) {
            if (!result.loggedIn) {
              setQrError(
                result.message ||
                  `扫码成功但会话未建立（cookies: ${result.cookieNames?.join(",") || "无"}）`,
              );
              stopPoll();
              return;
            }
            finishing = true;
            stopPoll();
            setQrStatus("登录成功，正在加载…");
            onSuccessRef.current();
            await onAuthenticatedRef.current();
            if (gen !== qrGenRef.current) return;
            onCloseRef.current();
          }
        } catch (error) {
          if (gen !== qrGenRef.current) return;
          setQrError(error instanceof Error ? error.message : String(error));
          stopPoll();
        }
      }, 2000);
    } catch (error) {
      if (gen !== qrGenRef.current) return;
      setQrError(error instanceof Error ? error.message : String(error));
    }
  }, [stopPoll]);

  startQrRef.current = startQr;

  useEffect(() => {
    if (!open) {
      cancelQr();
      return;
    }
    void startQrRef.current();
    return () => cancelQr();
  }, [open, cancelQr]);

  return { qrSvg, qrStatus, qrError, startQr, cancelQr };
}
