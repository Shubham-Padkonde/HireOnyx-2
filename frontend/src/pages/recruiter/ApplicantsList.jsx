import { useParams } from 'react-router-dom';
import Candidates from './Candidates';

export default function ApplicantsList() {
  const { id } = useParams();
  return <Candidates jobId={id} key={id} />;
}
