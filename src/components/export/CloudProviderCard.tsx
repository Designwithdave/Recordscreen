import React from "react";
import { motion } from "framer-motion";
import { HardDriveIcon, CheckmarkCircle02Icon, AlertCircleIcon, Loading01Icon, Unlink01Icon, SquareArrowDiagonal01Icon, Upload01Icon } from "hugeicons-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { AuthStatus, UploadResult } from "@/services/cloud/CloudProvider";

interface CloudProviderCardProps {
  providerName: string;
  providerIcon?: React.ReactNode;
  status: AuthStatus;
  accountEmail?: string | null;
  lastError?: string | null;
  onConnect: () => void;
  onDisconnect: () => void;
  onUpload?: () => void;
  uploadResult?: UploadResult | null;
  onOpenInDrive?: (fileId: string) => void;
  onCopyLink?: (link: string) => void;
  className?: string;
}

export function CloudProviderCard({
  providerName,
  providerIcon,
  status,
  accountEmail,
  lastError,
  onConnect,
  onDisconnect,
  onUpload,
  uploadResult,
  onOpenInDrive,
  onCopyLink,
  className,
}: CloudProviderCardProps) {
  const isConnected = status === "connected";
  const isConnecting = status === "connecting";
  const isExpired = status === "expired";
  const hasError = status === "error";

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      className={cn(
        "p-4 rounded-xl border transition-colors",
        isConnected
          ? "bg-green-500/5 border-green-500/20"
          : isExpired
          ? "bg-amber-500/5 border-amber-500/20"
          : hasError
          ? "bg-red-500/5 border-red-500/20"
          : "bg-secondary/20 border-border/30",
        className
      )}
    >
      <div className="flex items-center gap-3">
        <div
          className={cn(
            "h-10 w-10 rounded-xl flex items-center justify-center shrink-0",
            isConnected
              ? "bg-green-500/10 text-green-400"
              : isExpired
              ? "bg-amber-500/10 text-amber-400"
              : hasError
              ? "bg-red-500/10 text-red-400"
              : "bg-secondary/40 text-muted-foreground"
          )}
        >
          {providerIcon ?? <HardDriveIcon className="h-5 w-5" />}
        </div>

        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <p className="text-sm font-semibold">{providerName}</p>
            {isConnected && (
              <span className="flex items-center gap-1 text-[10px] text-green-400">
                <CheckmarkCircle02Icon className="h-3 w-3" />
                Connected
              </span>
            )}
            {isExpired && (
              <span className="flex items-center gap-1 text-[10px] text-amber-400">
                <AlertCircleIcon className="h-3 w-3" />
                Expired
              </span>
            )}
            {isConnecting && (
              <span className="flex items-center gap-1 text-[10px] text-blue-400">
                <Loading01Icon className="h-3 w-3 animate-spin" />
                Connecting...
              </span>
            )}
            {hasError && (
              <span className="flex items-center gap-1 text-[10px] text-red-400">
                <AlertCircleIcon className="h-3 w-3" />
                Error
              </span>
            )}
          </div>

          {isConnected && accountEmail && (
            <p className="text-[11px] text-muted-foreground truncate mt-0.5">
              {accountEmail}
            </p>
          )}

          {!isConnected && !isConnecting && (
            <p className="text-[11px] text-muted-foreground mt-0.5">
              Store recordings directly in {providerName}
            </p>
          )}

          {hasError && lastError && (
            <p className="text-[10px] text-red-400/70 mt-0.5 truncate">
              {lastError}
            </p>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isConnected && onUpload && !uploadResult && (
            <Button
              onClick={onUpload}
              size="sm"
              className="h-8 gap-1.5 text-xs bg-green-600 hover:bg-green-700"
            >
              <Upload01Icon className="h-3.5 w-3.5" />
              Upload
            </Button>
          )}

          {isConnected && uploadResult && (
            <div className="flex items-center gap-1">
              <Button
                onClick={() => onOpenInDrive?.(uploadResult.fileId)}
                size="sm"
                variant="outline"
                className="h-8 gap-1 text-xs"
              >
                <SquareArrowDiagonal01Icon className="h-3 w-3" />
                Open
              </Button>
              <Button
                onClick={() => {
                  const link = uploadResult.webViewLink ?? uploadResult.webContentLink;
                  if (link && onCopyLink) onCopyLink(link);
                }}
                size="sm"
                variant="outline"
                className="h-8 gap-1 text-xs"
              >
                Copy Link
              </Button>
            </div>
          )}

          {isConnected && (
            <Button
              onClick={onDisconnect}
              size="icon"
              variant="ghost"
              className="h-8 w-8 text-muted-foreground hover:text-red-400"
              title="Disconnect"
            >
              <Unlink01Icon className="h-4 w-4" />
            </Button>
          )}

          {!isConnected && !isConnecting && (
            <Button
              onClick={onConnect}
              size="sm"
              className="h-8 gap-1.5 text-xs bg-blue-600 hover:bg-blue-700"
            >
              <HardDriveIcon className="h-3.5 w-3.5" />
              Connect
            </Button>
          )}
        </div>
      </div>

      {/* Recent upload info */}
      {isConnected && uploadResult && (
        <div className="mt-3 pt-3 border-t border-border/30">
          <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
            <CheckmarkCircle02Icon className="h-3 w-3 text-green-400" />
            <span className="font-medium text-green-400">{uploadResult.fileName}</span>
            <span>uploaded successfully</span>
          </div>
        </div>
      )}
    </motion.div>
  );
}
