import { LLM } from '../../interfaces/llm.interface';
import { ITaskEvaluator, EvaluatorInput, EvaluatorOutput } from '../../interfaces/agent.interface';
import { EvaluatorConfig } from '../../types/agent-types';
import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import { JsonOutputParser } from '@langchain/core/output_parsers';
import { TASK_EVALUATOR_PROMPT } from './task-evaluator.prompt';
import { DomService } from '@/infra/services/dom-service';

/**
 * TaskEvaluatorAgent - Evaluates strategic task completion success
 * 
 * This agent determines whether a strategic task was successfully completed by:
 * 1. Comparing expected outcomes with actual page state changes
 * 2. Analyzing micro-action results and their cumulative effect
 * 3. Looking for user-observable evidence of success
 * 4. Providing confidence scores and reasoning
 * 
 * Key principles:
 * - Focuses on strategic success, not just micro-action execution
 * - Evaluates user-observable outcomes, not technical details
 * - Provides actionable feedback for replanning
 * - Uses conservative confidence scoring
 */
export class TaskEvaluatorAgent implements ITaskEvaluator {
  public readonly name = 'TaskEvaluator';
  public readonly maxRetries: number;

  private domService: DomService;
  private llm: LLM;

  constructor(llm: LLM, config: EvaluatorConfig) {
    this.llm = llm;
    this.domService = config.domService;
    this.maxRetries = config.maxRetries || 3;
  }

  /**
   * Evaluate the success of a strategic task execution
   */
  async execute(input: EvaluatorInput): Promise<EvaluatorOutput> {
    if (!this.validateInput(input)) {
      throw new Error('Invalid evaluator input provided');
    }

    // FUTURE: This class should not be responsible for collecting screenshots
    // But for now, we will inject the domService to get the screenshots
    const { screenshot, pristineScreenshot } = await this.domService.getInteractiveElements();
    input.screenshots = {
      before: screenshot,
      after: pristineScreenshot
    };
    
    const systemMessage = new SystemMessage({ content: TASK_EVALUATOR_PROMPT });
    
    const userPrompt = this.buildEvaluationPrompt(input);
    const messages = [systemMessage];
    
    if (input.screenshots?.before && input.screenshots?.after) {
      messages.push(new HumanMessage({
        content: [
          { type: 'text', text: userPrompt },
          { 
            type: 'image_url', 
            image_url: { 
              url: input.screenshots.before, 
              detail: 'high' 
            } 
          },
          { 
            type: 'image_url', 
            image_url: { 
              url: input.screenshots.after, 
              detail: 'high' 
            } 
          }
        ]
      }));
    } else {
      messages.push(new HumanMessage({ content: userPrompt }));
    }
    
    const parser = new JsonOutputParser<{
      success: boolean;
      confidence: number;
      evidence: string;
      reason: string;
      suggestions: string[];
    }>();

    const evaluation = await this.llm.invokeAndParse(messages, parser);
    
    const output: EvaluatorOutput = {
      stepId: input.step.getId().toString(),
      success: evaluation.success,
      confidence: evaluation.confidence,
      evidence: evaluation.evidence || 'No evidence provided',
      reason: evaluation.reason || 'No reason provided',
      suggestions: evaluation.suggestions || []
    };

    if (!this.validateOutput(output)) {
      throw new Error('Generated invalid evaluator output');
    }

    return output;
  }

  validateInput(input: EvaluatorInput): boolean {
    return !!(
      input &&
      input.step &&
      input.step.getId() &&
      input.step.getDescription() &&
      input.beforeState &&
      input.afterState &&
      Array.isArray(input.microActions) &&
      Array.isArray(input.results)
    );
  }

  validateOutput(output: EvaluatorOutput): boolean {
    return !!(
      output &&
      typeof output.stepId === 'string' &&
      typeof output.success === 'boolean' &&
      typeof output.confidence === 'number' &&
      output.confidence >= 0 &&
      output.confidence <= 1 &&
      typeof output.evidence === 'string' &&
      typeof output.reason === 'string'
    );
  }

  private buildEvaluationPrompt(input: EvaluatorInput): string {
    const { step, afterState, microActions, results } = input;

    const microActionsText = microActions.map((action, idx) => {
      const result = results[idx];
      const status = result?.success ? '✅' : '❌';
      return `${status} ${action.type}: ${action.description || 'No description'}${result?.error ? ` (Error: ${result.error})` : ''}`;
    }).join('\n');

    // Special emphasis for extraction tasks
    const extractionGuidance = microActions.some(action => action.type === 'extract') ? `
IMPORTANT: This is an EXTRACTION task. Success is determined by:
1. Whether data was successfully extracted and stored in extractedData
2. The presence of meaningful content in the extracted data
3. The extracted data relates to the expected outcome

Extracted Data Present: ${afterState.extractedData && Object.keys(afterState.extractedData).length > 0 ? 'YES' : 'NO'}
` : '';

    return `
STRATEGIC TASK EVALUATION:

TASK DETAILS:
- Description: ${step.getDescription()}
- Expected Outcome: ${step.getDescription()} completion
${extractionGuidance}
EXECUTION RESULTS:
${microActionsText}

${input.screenshots ? 'VISUAL EVIDENCE:\nCompare the before and after screenshots to verify task completion.' : ''}

Based on this information, evaluate whether the STRATEGIC TASK was completed successfully.
${microActions.some(action => action.type === 'extract') ? 'For extraction tasks: If meaningful data was extracted, the task is successful.' : 'Remember: Focus on whether the expected outcome was achieved, not just whether micro-actions executed.'}

Your response must be valid JSON in the specified format.
    `;
  }
}