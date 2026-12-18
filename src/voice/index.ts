// The voice level (docs/09-voice-brief.md): people answer as themselves.
//
// The simulation decides what a person knows (`frameFor`), what they will tell, keep back
// or bend, and their stance (`decideSpeech`); `speak` puts that decision into words via
// offline templates by default or through `src/ai/client.ts` when configured.

export { frameFor } from './frame.ts';
export { decideSpeech } from './decide.ts';
export { buildModelMessages, createVoiceSession, frameDecisionHash, speak, speakTemplate } from './speak.ts';
export { VOICE_CONTENT } from './content.ts';
export type {
  AskerView,
  Disposition,
  FactDecision,
  SpeakOptions,
  SpeakerFrame,
  SpeakerSelfView,
  SpeechDecision,
  Stance,
  Topic,
  VoiceFact,
  VoiceReply,
  VoiceSession,
} from './types.ts';
