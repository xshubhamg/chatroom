// Shared types for WebSocket protocol between server and client

export interface ChatMessage {
  id: string;
  content: string;
  username: string;
  timestamp: number;
  readBy: string[];
}

// Messages sent from client → server
export type ClientMessage =
  | { type: "message"; content: string; username: string }
  | { type: "typing"; username: string }
  | { type: "stop-typing"; username: string }
  | { type: "read"; messageId: string; username: string }
  | { type: "destroy" };

// Messages sent from server → client
export type ServerMessage =
  | {
      type: "init";
      ttl: number;
      messages: ChatMessage[];
      onlineUsers: string[];
    }
  | { type: "message"; message: ChatMessage }
  | { type: "typing"; username: string }
  | { type: "stop-typing"; username: string }
  | { type: "read"; messageId: string; username: string }
  | { type: "system"; content: string; timestamp: number }
  | { type: "user-joined"; username: string }
  | { type: "user-left"; username: string }
  | { type: "destroyed" }
  | { type: "error"; message: string };
