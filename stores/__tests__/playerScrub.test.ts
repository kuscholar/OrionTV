import usePlayerStore from '../playerStore';
import Toast from 'react-native-toast-message';
jest.mock('react-native-toast-message',()=>({show:jest.fn()}));
jest.mock('@/services/storage',()=>({PlayRecordManager:{save:jest.fn()},PlayerSettingsManager:{}}));
jest.mock('../detailStore',()=>({__esModule:true,default:{getState:()=>({detail:null})},episodesSelectorBySource:jest.fn()}));
jest.mock('@/utils/Logger',()=>({withTag:()=>({debug:jest.fn(),info:jest.fn(),error:jest.fn(),warn:jest.fn()})}));
const paused={isLoaded:true,isPlaying:false,shouldPlay:false,positionMillis:120000,durationMillis:600000};
const setStatusAsync=jest.fn(),save=jest.fn();
beforeEach(()=>{
 jest.clearAllMocks();usePlayerStore.getState().reset();
 usePlayerStore.setState({videoRef:{current:{setStatusAsync} as any},status:paused as any,
 currentEpisodeIndex:3,isLoading:false,progressPosition:.2,_savePlayRecord:save});
 setStatusAsync.mockResolvedValue({...paused,positionMillis:300000,isPlaying:true,shouldPlay:true});
});
test('preview clamps the timeline without changing playback or triggering network seeks',()=>{
 const store=usePlayerStore.getState();store.previewScrub(900000);expect(usePlayerStore.getState().scrubPositionMillis).toBe(600000);
 store.previewScrub(-1000);expect(usePlayerStore.getState().scrubPositionMillis).toBe(0);
 store.previewScrub(NaN);expect(usePlayerStore.getState().scrubPositionMillis).toBe(0);
 expect(setStatusAsync).not.toHaveBeenCalled();expect(usePlayerStore.getState().status).toEqual(paused);
});
test('confirmation submits exactly one atomic seek and play and saves the chosen position',async()=>{
 usePlayerStore.getState().previewScrub(300000);
 await Promise.all([usePlayerStore.getState().commitScrub(),usePlayerStore.getState().commitScrub()]);
 expect(setStatusAsync).toHaveBeenCalledTimes(1);expect(setStatusAsync).toHaveBeenCalledWith({positionMillis:300000,shouldPlay:true});
 expect(usePlayerStore.getState()).toMatchObject({scrubPositionMillis:null,scrubCommitting:false,progressPosition:.5,showControls:false,currentEpisodeIndex:3});
 expect(save).toHaveBeenCalledWith({play_time:300},{immediate:true});
});
test('return cancels preview without seeking or moving current progress',()=>{
 usePlayerStore.getState().previewScrub(300000);usePlayerStore.getState().cancelScrub();
 expect(usePlayerStore.getState()).toMatchObject({scrubPositionMillis:null,progressPosition:.2});expect(setStatusAsync).not.toHaveBeenCalled();
});
test('a failed jump retains the paused target so confirmation can retry',async()=>{
 setStatusAsync.mockRejectedValue(new Error('offline'));usePlayerStore.getState().previewScrub(300000);
 await usePlayerStore.getState().commitScrub();expect(usePlayerStore.getState()).toMatchObject({scrubPositionMillis:300000,scrubCommitting:false,status:paused});
 expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({type:'error'}));
});
test('an old pending jump cannot overwrite a changed episode',async()=>{
 let finish!:(value:any)=>void;setStatusAsync.mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
 usePlayerStore.getState().previewScrub(300000);const pending=usePlayerStore.getState().commitScrub();
 usePlayerStore.getState().reset();usePlayerStore.setState({currentEpisodeIndex:4});finish({...paused,isPlaying:true,positionMillis:300000});await pending;
 expect(usePlayerStore.getState()).toMatchObject({currentEpisodeIndex:4,status:null,scrubPositionMillis:null});expect(save).not.toHaveBeenCalled();
});
test('buffering and loading another source do not accept paused scrubbing',()=>{
 usePlayerStore.setState({status:{...paused,shouldPlay:true} as any});usePlayerStore.getState().previewScrub(300000);
 expect(usePlayerStore.getState().scrubPositionMillis).toBeNull();
 usePlayerStore.setState({status:paused as any,isLoading:true});usePlayerStore.getState().previewScrub(300000);
 expect(usePlayerStore.getState().scrubPositionMillis).toBeNull();
});
